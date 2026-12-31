import { PAY_RATES } from './payRates.js';
import { parseTaxCode } from './tax.js';

// Migrate settings if they contain old rank names from a previous version
const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const validPayPoint = (rank, service) => !!PAY_RATES[rank]?.[service];

export const migrateSettings = s => {
  const def = { rank:'', service:'' };
  if (!s || typeof s !== 'object') return def;
  // The last theme picked, synced so a new device opens in it (App checks
  // it's a real theme id before using it).
  const theme = typeof s.theme === 'string' && /^[a-z0-9]{2,24}$/.test(s.theme) ? s.theme : null;
  // When it was picked (ms), so the newest pick wins between devices.
  const themeAt = theme && Number.isFinite(Number(s.themeAt)) && Number(s.themeAt) > 0 ? Number(s.themeAt) : null;
  const withTheme = o => { if (theme) { o.theme = theme; if (themeAt) o.themeAt = themeAt; } return o; };
  // Rank and pay point are kept only as a valid pair; everything else below
  // is kept either way, so nothing set up part-way through setup is lost.
  const out = validPayPoint(s.rank, s.service) ? { rank:s.rank, service:s.service } : { ...def };
  // Dated pay point changes (see payPointOn in payRates.js), kept only if
  // every step is a real pay point with a sensible date.
  if (out.rank && Array.isArray(s.payHistory)) {
    const h = s.payHistory.filter(x => x && typeof x === 'object' && validPayPoint(x.rank, x.service) && (x.from === '' || validDate(x.from)));
    if (h.length) out.payHistory = h.map(x => ({ from:x.from, rank:x.rank, service:x.service }));
  }
  // "Overtime already paid this tax year" (see importedShares in payroll.js).
  const imp = s.paidImport;
  if (imp && typeof imp === 'object' && Number.isInteger(Number(imp.taxYear)) && Number(imp.gross) > 0 && Number(imp.amount) > 0
      && (imp.basis === 'gross' || imp.basis === 'net') && validDate(imp.upTo)) {
    out.paidImport = { taxYear:Number(imp.taxYear), amount:Number(imp.amount), basis:imp.basis, gross:Number(imp.gross), upTo:imp.upTo };
  }
  // Monthly deductions (Police Federation, ATOC, savings…), each named with a
  // monthly amount, taken off after tax or before tax and NI. The amount is
  // kept as typed so a half-entered "12." survives a save.
  if (Array.isArray(s.deductions)) {
    const d = s.deductions.filter(x => x && typeof x === 'object' && typeof x.id === 'string' && x.id.length <= 40)
      .slice(0, 30)
      .map(x => ({ id:x.id, name: typeof x.name === 'string' ? x.name.slice(0, 40) : '',
        amount: (a => /^\d{0,6}(\.\d{0,2})?$/.test(a) ? a : '')(typeof x.amount === 'number' && Number.isFinite(x.amount) ? String(Math.round(x.amount*100)/100) : typeof x.amount === 'string' ? x.amount : ''),
        when: x.when === 'before' ? 'before' : 'after',
        // Pay months it's skipped, by their label ("January 2027").
        off: Array.isArray(x.off) ? x.off.filter(m => typeof m === 'string' && /^[A-Za-z]+ \d{4}$/.test(m)).slice(0, 60) : [],
        // Amount changes from a given pay month onwards.
        changes: Array.isArray(x.changes) ? x.changes.filter(c => c && typeof c.from === 'string' && /^[A-Za-z]+ \d{4}$/.test(c.from)
          && /^\d{0,6}(\.\d{0,2})?$/.test(String(c.amount))).slice(0, 24).map(c => ({ from:c.from, amount:String(c.amount) })) : [] }));
    if (d.length) out.deductions = d;
  }
  // Tax code (More › Config) and changes to it from a pay month, kept only
  // when each code reads as a real one. Left out entirely for 1257L
  // cumulative with no changes, the default.
  const tc = s.taxCode;
  if (tc && typeof tc === 'object') {
    const code = parseTaxCode(tc.code).ok ? parseTaxCode(tc.code).code : '1257L';
    const basis = tc.basis === 'month1' ? 'month1' : 'cumulative';
    const changes = Array.isArray(tc.changes) ? tc.changes.filter(c => c && typeof c === 'object' && typeof c.id === 'string' && c.id.length <= 40
      && typeof c.from === 'string' && /^[A-Za-z]+ \d{4}$/.test(c.from) && parseTaxCode(c.code).ok).slice(0, 24)
      .map(c => ({ id:c.id, from:c.from, code:parseTaxCode(c.code).code, basis: c.basis === 'month1' ? 'month1' : 'cumulative' })) : [];
    if (code !== '1257L' || basis !== 'cumulative' || changes.length) out.taxCode = { code, basis, changes };
  }
  // The payslip's "Is your tax code 1257L?" reminder has been answered.
  if (s.taxCodeChecked === true) out.taxCodeChecked = true;
  // Taxable pay and tax to date copied from a real payslip (More › Config).
  const y = s.payslipYtd;
  if (y && typeof y === 'object' && typeof y.month === 'string' && /^[A-Za-z]+ \d{4}$/.test(y.month)
    && [y.taxable, y.tax].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7))
  {
    const r = x => Math.round(x*100)/100;
    out.payslipYtd = { month:y.month, taxable:r(y.taxable), tax:r(y.tax) };
  }
  // Police pension opt-out (More › Monthly deductions): opted out, or back
  // in, from a pay month onwards. Anyone with none of these pays into it.
  if (Array.isArray(s.pensionOptOut)) {
    const po = s.pensionOptOut.filter(c => c && typeof c === 'object' && typeof c.from === 'string' && /^[A-Za-z]+ \d{4}$/.test(c.from))
      .map(c => ({ from:c.from, out: c.out !== false }))
      // One change per month (the latest), keeping the most recent 12.
      .filter((c, i, a) => !a.slice(i + 1).some(x => x.from === c.from)).slice(-12);
    if (po.length) out.pensionOptOut = po;
  }
  // Student loan (More › Monthly deductions): which plan, and whether a
  // postgraduate loan is being repaid, from a pay month onwards.
  if (Array.isArray(s.studentLoan)) {
    const sl = s.studentLoan.filter(c => c && typeof c === 'object' && typeof c.from === 'string' && /^[A-Za-z]+ \d{4}$/.test(c.from))
      .map(c => ({ from:c.from, plan: ['1','2','4','5'].includes(c.plan) ? c.plan : 'none', pg: c.pg === true }))
      .filter((c, i, a) => !a.slice(i + 1).some(x => x.from === c.from)).slice(-24);
    if (sl.length) out.studentLoan = sl;
  }
  // "Add it later" from setup's moved-forces step: Home reminds them.
  if (s.p45Later === true) out.p45Later = true;
  // Moved forces this tax year (More › Config): the switch and the P45's
  // leaving date, total pay and total tax to date.
  const f = s.forceMove;
  if (f && typeof f === 'object' && f.on === true && typeof f.leaving === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.leaving)
    && [f.pay, f.tax].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7) && f.tax <= f.pay)
    out.forceMove = { on:true, leaving:f.leaving, pay:Math.round(f.pay*100)/100, tax:Math.round(f.tax*100)/100 };
  return withTheme(out);
};

// Records that could crash the app (not an object, no id, or no proper
// date) are dropped rather than trusted — whether they come from this
// device's storage, a backup file or the cloud.
const isRecord = x => x && typeof x === 'object' && !Array.isArray(x)
  && ((typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 64) || Number.isFinite(x.id))
  && validDate(x.date);
// Shifts and TOIL are flat records of text, numbers and true/false. Anything
// else (an object where text belongs, a huge string) would crash a screen
// that renders it — and once synced, crash every device — so it's dropped.
const MAX_ROWS = 20000;
const flatten = x => {
  const out = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string') out[k] = v.slice(0, 2000);
    else if (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean' || v === null || v === undefined) out[k] = v;
  }
  return out;
};
// One record per id (the last wins, as the newest copy), capped in number.
const dedupe = list => { const m = new Map(); for (const x of list) m.set(String(x.id), x); return [...m.values()].slice(-MAX_ROWS); };
export const cleanToilTaken = list => dedupe((Array.isArray(list) ? list : [])
  .filter(t => isRecord(t) && Number.isFinite(Number(t.hours)))
  .map(t => ({ ...flatten(t), hours: Number(t.hours), note: typeof t.note === 'string' ? t.note.slice(0, 2000) : '' })));

// CARMS submission tracking predates this migration for any entry already
// on the device — defaulting those to "submitted" rather than suddenly
// flagging years of past shifts as outstanding. Only entries created going
// forward start out genuinely unsubmitted (see blankForm). Submission dates
// default to the shift's own date for the same reason — there's no real
// record of when a pre-existing entry was actually submitted, and falling
// back to the shift date keeps historical period attribution exactly where
// it already was rather than silently reshuffling old pay periods.
export const migrateEntries = list => dedupe((Array.isArray(list) ? list : []).filter(isRecord).map(flatten).map(e => ({
  ...e,
  otSubmitted: e.otSubmitted===undefined ? true : e.otSubmitted,
  paSubmitted: e.paSubmitted===undefined ? true : e.paSubmitted,
  otSubmittedDate: validDate(e.otSubmittedDate) ? e.otSubmittedDate : e.date,
  paSubmittedDate: validDate(e.paSubmittedDate) ? e.paSubmittedDate : e.date,
})));

// Parses and validates an uploaded backup file before any of it reaches
// state — handleImport in App.jsx used to hand d.entries straight to
// setEntries with no check at all, unlike the two lines right next to it
// (migrateSettings already defends against a falsy/invalid settings
// object; d.toilTaken||[] already falls back explicitly). An entries value
// that's missing or not actually an array — the wrong file was picked, or
// a valid-JSON file that just isn't a backup — used to set entries to
// undefined, which is fatal, not silent: every entries.filter/.map/.forEach
// throughout the app assumes an array, and the very next render crashes.
// toilTaken is checked the same way but not migrated — it never had a
// CARMS-submission concept, so running migrateEntries over it would just
// bolt on fields (otSubmitted, otSubmittedDate...) that don't belong on a
// TOIL record at all.
export const parseBackupFile = jsonText => {
  let d;
  try { d = JSON.parse(jsonText); }
  catch (e) { return { ok:false, error:"That file isn't valid — it doesn't look like a backup at all." }; }
  if (!d || typeof d !== 'object' || !Array.isArray(d.entries)) {
    return { ok:false, error:"That doesn't look like an Overtime & Shift Tracker backup file." };
  }
  const entries = migrateEntries(d.entries);
  const toilTaken = cleanToilTaken(d.toilTaken);
  const skipped = (d.entries.length - entries.length) + ((Array.isArray(d.toilTaken) ? d.toilTaken.length : 0) - toilTaken.length);
  return {
    ok: true,
    entries,
    // An older backup without settings keeps the rank and pay point you
    // already have, rather than blanking them.
    settings: d.settings ? migrateSettings(d.settings) : null,
    toilTaken,
    skipped,
  };
};
