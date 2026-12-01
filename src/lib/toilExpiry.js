import { generateFYPeriods, getFYStartYearFor } from './payPeriods.js';

// TOIL expires three months after it's banked. Whatever's still unused then
// is paid as overtime, at the rate it was earned at, in the pay month for
// the day it expired (as if submitted that day). Taking TOIL uses up the
// oldest hours first.

export const TOIL_EXPIRY_MONTHS = 3;

// Same day n months on; a day the month doesn't have becomes its last day
// (30 Nov + 3 months = 28 Feb).
export const addMonthsISO = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};

// The pay month ("April 2027") whose overtime period holds a date.
export const payMonthForDate = iso => {
  const p = generateFYPeriods(getFYStartYearFor(iso)).find(x => iso >= x.start && iso <= x.end);
  return p ? p.month : null;
};

const EPS = 1e-6;

// earned: [{ id, date, hours, ratePerHour }] — hours banked (worked × the
//   rate's multiplier) and the overtime pay per banked hour (the hourly rate).
// taken:  [{ id, date, hours }]
// Returns each batch with what was used, what's left, when it expires, and
// (once expired) the hours and pay that turned into overtime.
export const toilExpiry = ({ earned, taken, today }) => {
  const batches = earned.map(b => ({ ...b, expiresOn: addMonthsISO(b.date, TOIL_EXPIRY_MONTHS), used: 0, left: b.hours, expiredHours: 0 }))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  // Events in date order. On the same day: banked first, then taken, then
  // expiry at the end of the day (so TOIL can still be taken on its last day).
  const ev = [
    ...batches.map(b => ({ d: b.date, k: 0, b })),
    ...taken.map(t => ({ d: t.date, k: 1, t })),
    ...batches.filter(b => b.expiresOn < today).map(b => ({ d: b.expiresOn, k: 2, b })),
  ].sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k);
  const open = [];
  let deficit = 0;   // taken beyond what was available, cleared by later TOIL
  for (const e of ev) {
    if (e.k === 0) {
      open.push(e.b);
      if (deficit > EPS) { const u = Math.min(deficit, e.b.left); e.b.left -= u; e.b.used += u; deficit -= u; }
    } else if (e.k === 1) {
      let need = Math.max(0, Number(e.t.hours) || 0);
      for (const b of open) { if (need <= EPS) break; const u = Math.min(need, b.left); b.left -= u; b.used += u; need -= u; }
      deficit += need;
    } else if (e.b.left > EPS) {
      e.b.expiredHours = e.b.left; e.b.left = 0;
    }
    for (let i = open.length - 1; i >= 0; i--) if (open[i].left <= EPS && (open[i].expiredHours > 0 || open[i].used >= open[i].hours - EPS)) open.splice(i, 1);
  }
  return batches.map(b => {
    const expired = b.expiresOn < today;
    const paid = Math.round(b.expiredHours * (b.ratePerHour || 0) * 100 + 1e-6) / 100;
    return {
      ...b,
      left: Math.max(0, b.left),
      status: expired ? (b.expiredHours > EPS ? 'expired' : 'used') : (b.left > EPS ? 'active' : 'used'),
      paid, paidIn: b.expiredHours > EPS ? payMonthForDate(b.expiresOn) : null,
      paysIn: payMonthForDate(b.expiresOn),
      valueLeft: Math.round(Math.max(0, b.left) * (b.ratePerHour || 0) * 100 + 1e-6) / 100,
    };
  });
};
