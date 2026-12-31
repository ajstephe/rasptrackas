// Student loan deductions (More › Monthly deductions). Payroll takes them
// on each month's pay on its own, the same pay NI is worked out on (gross
// less salary sacrifice; the police pension doesn't lower it): 9% of the
// part over the plan's monthly threshold (6% for a postgraduate loan),
// rounded down to the whole pound. A postgraduate loan is taken on top of
// any plan, each worked out separately.
//
// settings.studentLoan is a list of changes, { from:'April 2026', plan, pg },
// the latest one on or before a pay month winning: plan is '1', '2', '4',
// '5' or 'none'; pg is whether a postgraduate loan is being repaid. None
// means no student loan.
import { monthOrdinal } from './deductions.js';
import { getUKTaxYearStart } from './payPeriods.js';

export const SL_PLANS = ['1', '2', '4', '5'];
export const SL_RATE = { plan: 0.09, pg: 0.06 };

// Yearly thresholds by tax year (the year the tax year starts in). A tax
// year not listed uses the latest one before it. Plan 5 repayments start
// in April 2026. Sources: GOV.UK and HMRC's employer guidance.
export const SL_THRESHOLDS = {
  2024: { '1':24990, '2':27295, '4':31395, '5':null, pg:21000 },
  2025: { '1':26065, '2':28470, '4':32745, '5':null, pg:21000 },
  2026: { '1':26900, '2':29385, '4':33795, '5':25000, pg:21000 },
  // 2027/28: Plan 1 and 5 announced; Plan 2 and postgraduate frozen.
  // Plan 4 not yet announced, so it stays at 2026/27's until it is.
  2027: { '1':28005, '2':29385, '4':33795, '5':26025, pg:21000 },
};
const YEARS = Object.keys(SL_THRESHOLDS).map(Number).sort((a, b) => a - b);

export const thresholdsFor = payDate => {
  const y = Number(getUKTaxYearStart(payDate).slice(0, 4));
  const pick = [...YEARS].reverse().find(k => k <= y) ?? YEARS[0];
  return SL_THRESHOLDS[pick];
};

// The monthly threshold payroll uses: a twelfth of the year's, in pence.
export const monthlyThreshold = (annual) => Math.floor(annual / 12 * 100) / 100;

const NONE = { plan: 'none', pg: false };
export const hasStudentLoan = s => !!s && (s.plan !== 'none' || s.pg);

// The student loan(s) being repaid in a pay month.
export const slPlanOn = (settings, month) => {
  const h = settings && settings.studentLoan;
  if (!Array.isArray(h) || !h.length || !month) return NONE;
  const at = monthOrdinal(month);
  let pick = null, best = -Infinity;
  for (const c of h) {
    const o = monthOrdinal(c && c.from);
    if (Number.isFinite(o) && o <= at && o >= best) { best = o; pick = c; }
  }
  return pick ? { plan: SL_PLANS.includes(pick.plan) ? pick.plan : 'none', pg: pick.pg === true } : NONE;
};

// What a month's pay has taken off for student loans: { plan, pg, total }.
export const payeSL = (monthPay, state, payDate) => {
  if (!hasStudentLoan(state) || !payDate) return { plan: 0, pg: 0, total: 0 };
  const t = thresholdsFor(payDate);
  const take = (annual, rate) => annual == null ? 0 : Math.floor(rate * Math.max(0, monthPay - monthlyThreshold(annual)) + 1e-9);
  const plan = state.plan !== 'none' ? take(t[state.plan], SL_RATE.plan) : 0;
  const pg = state.pg ? take(t.pg, SL_RATE.pg) : 0;
  return { plan, pg, total: plan + pg };
};

export const slPlanLabel = s => [s.plan !== 'none' && `Plan ${s.plan}`, s.pg && 'Postgraduate'].filter(Boolean).join(' + ') || 'None';
