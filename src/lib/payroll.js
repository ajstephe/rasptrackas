import { calcEntry, isOtSubmitted, isPaSubmitted, effectiveOtDate, paPayDate, paPayDateFor } from './calc.js';
import { pensionTierRate, payeTaxToDate, payeNI, payeBandName, taxToDateFor, taxCodeOn, LONDON_WEIGHTING, LONDON_ALLOWANCE, LONDON_ALLOWANCE_PARTS } from './tax.js';
import { RATE_CHANGE_DATE } from './payPeriods.js';
import { svcDataOn } from './payRates.js';
import { deductionsFor } from './deductions.js';
import { paidByPreviousForce, p45For } from './forceMove.js';
import { slPlanOn, payeSL } from './studentLoan.js';

// ─── payroll: one pay month = one PAYE tax month ─────────────────────────────
// Pay lands on the 20th of the month each pay period is named after, or the
// Friday before when the 20th is a weekend (confirmed pay run dates: 19 June,
// 18 September and 18 December 2026). "April pay" (shifts 9 Feb – 8 Mar) is
// paid on 20 April — after 6 April,
// which makes it month 1 of the tax year, and "March pay" month 12. The pay
// year and the tax year therefore line up exactly, and shifts stay in the
// pay month their dates put them in.
//
// Each pay month is taxed the way payroll does it (see the PAYE section of
// lib/tax.js): salary arrives as a twelfth of the annual figure, rounded to
// the penny, at the rate in force on the pay date; tax is cumulative on tax
// code 1257L; NI is on the month's pay alone.
const PAY_DAY = 20;
const MONTH_NUM = { January:1, February:2, March:3, April:4, May:5, June:6, July:7, August:8, September:9, October:10, November:11, December:12 };

export const payDateOf = period => {
  const [name, year] = period.month.split(' ');
  const d = new Date(Date.UTC(Number(year), MONTH_NUM[name]-1, PAY_DAY));
  const dow = d.getUTCDay();                        // 0 Sunday … 6 Saturday
  if (dow === 6) d.setUTCDate(PAY_DAY-1);           // Saturday → Friday 19th
  if (dow === 0) d.setUTCDate(PAY_DAY-2);           // Sunday → Friday 18th
  return d.toISOString().slice(0,10);
};

// A month's salary, London Weighting and London Allowance, at the rates
// in force on its pay date.
export const monthlyPay = (svcData, payDate) => {
  const post = payDate >= RATE_CHANGE_DATE;
  const salaryAnnual = svcData ? svcData.salary[post?'post':'pre'] : 0;
  const lwAnnual = LONDON_WEIGHTING[post?'post':'pre'];
  const pence = x => Math.round((x + Number.EPSILON)*100)/100;
  const salary = pence(salaryAnnual/12), lw = pence(lwAnnual/12), la = pence(LONDON_ALLOWANCE[post?'post':'pre']/12);
  // The three London Allowance lines, as the payslip shows them.
  const P = LONDON_ALLOWANCE_PARTS, k = post?'post':'pre';
  const laParts = { la1: pence(P.la1[k]/12), la2: pence(P.la2[k]/12), laVar: pence(P.laVar[k]/12) };
  return { salary, lw, la, laParts, base: salary+lw+la, pensionable: salary+lw, annualPensionable: salaryAnnual+lwAnnual };
};

// The money parts of one entry that have been claimed: overtime and PA are
// claimed separately, so each lands in the pay month of its own claim date
// (PA on its own schedule: the month after it goes in, see paPayDate).
export const claimedParts = (e, settings) => {
  const c = calcEntry(e, settings);
  const parts = [];
  if (c.h1+c.h2+c.h3 > 0 && isOtSubmitted(e) && c.ot > 0) parts.push({ kind:'ot', date:effectiveOtDate(e), amount:c.ot, entry:e });
  if (c.pa > 0 && isPaSubmitted(e)) parts.push({ kind:'pa', date:paPayDate(e), amount:c.pa, entry:e });
  return parts;
};

const zeroResult = { tax:0, ni:0, sl:0, net:0, rate:0, bandName:null };

// Tax and NI on a slice of pay added to a payslip: `payBefore` is taxable
// pay to date before it, `monthPayBefore` this month's gross before it.
// A pay month's tax as a function of taxable pay to date: on a cumulative
// code, tax due for the year so far at that month; on a month 1 code, tax
// already paid plus tax on this month's pay alone. Either way, the month's
// tax is tax(pay to date after it) less the tax paid before it.
const monthTaxFns = ({ taxMonth, cumPrev=0, paidBefore=0, taxInfo, taxBasis, slPlan=null, payDate=null }) => {
  const m1 = taxBasis === 'month1';
  return {
    tax: x => m1 ? paidBefore + taxToDateFor(x - cumPrev, 1, taxInfo) : taxToDateFor(x, taxMonth, taxInfo),
    band: x => m1 ? payeBandName(x - cumPrev, 1, taxInfo) : payeBandName(x, taxMonth, taxInfo),
    // Student loan on a month's pay (worked out like NI, on the month alone).
    sl: x => payeSL(x, slPlan, payDate).total,
  };
};
const paySlice = (fns, payBefore, amount, monthPayBefore) => {
  if (amount <= 0) return zeroResult;
  const tax = fns.tax(payBefore+amount) - fns.tax(payBefore);
  const ni  = payeNI(monthPayBefore+amount) - payeNI(monthPayBefore);
  const sl  = fns.sl(monthPayBefore+amount) - fns.sl(monthPayBefore);
  return { tax, ni, sl, net: amount-tax-ni-sl, rate: (tax+ni+sl)/amount*100, bandName: fns.band(payBefore+amount) };
};
const fnsOf = pb => monthTaxFns(pb);

// Take-home from a pay month's overtime and PA, stacked on top of that
// month's salary and everything earlier in the tax year.
export const periodNet = (pb, ot, pa) =>
  paySlice(fnsOf(pb), pb.cumBase, ot, pb.niBase ?? pb.baseAmt).net +
  paySlice(fnsOf(pb), pb.cumBase+ot, pa, (pb.niBase ?? pb.baseAmt)+ot).net;

// Taxable pay and tax to date from a real payslip (More › Config), as
// settings.payslipYtd = { month:'November 2026', taxable, tax }, for the
// pay month it came from.
// These are the payslip's This Emp figures; for someone who moved forces
// this tax year the P45's pay and tax (More › Config) are added, as the
// payslip's Prev Emp lines are.
export const ytdFor = (settings, month) => {
  const y = settings && settings.payslipYtd;
  if (!(y && y.month === month && Number.isFinite(y.taxable) && Number.isFinite(y.tax))) return null;
  const p = p45For(settings, month);
  return p ? { ...y, taxable: y.taxable + p.pay, tax: y.tax + p.tax } : y;
};

// Whether someone has opted out of the police pension for a pay month:
// settings.pensionOptOut is a list of { from:'December 2026', out } changes,
// the latest one on or before the month winning. None means they pay in.
export const pensionOptedOut = (settings, month) => {
  const h = settings && settings.pensionOptOut;
  if (!Array.isArray(h) || !h.length || !month) return false;
  const d = payDateOf({ month });
  let pick = null;
  for (const c of h) {
    if (!c || !c.from || !MONTH_NUM[c.from.split(' ')[0]]) continue;
    const cd = payDateOf({ month: c.from });
    if (cd <= d && (!pick || cd >= pick.d)) pick = { d: cd, out: c.out !== false };
  }
  return pick ? pick.out : false;
};

// Runs the twelve payslips of one pay year (= one tax year) given each
// month's overtime and PA. `svcData` pins one pay point (tests); otherwise
// each month uses the pay point in force on its pay date.
export const runPayYear = ({ periods, settings, svcData, money }) => {
  let cum = 0, taxToDate = 0, p45Applied = false;
  const baseCum = [0,0,0];   // salary, London Weighting, London Allowance, each after its pension
  let baseTax = [0,0,0];     // tax to date on the salary, then salary + LW, then all three
  return periods.map((p,i)=>{
    const payDate = payDateOf(p);
    const taxMonth = i+1;
    const svc = svcData !== undefined ? svcData : svcDataOn(settings, payDate);
    // A month paid by the previous force (More › Config › moved forces):
    // none of this force's pay, overtime or deductions. Its pay and tax are
    // on the P45, which takes over as pay and tax to date from the first
    // month here.
    const prevForce = paidByPreviousForce(settings, p.month);
    const m0 = monthlyPay(svc, payDate);
    const m = prevForce ? { ...m0, salary:0, lw:0, la:0, base:0, pensionable:0, laParts:{ la1:0, la2:0, laVar:0 } } : m0;
    // The P45 joins pay and tax to date from the first month this force pays,
    // including April when they left between 6 April and the April payday.
    if (!prevForce && !p45Applied) { const p45 = p45For(settings, p.month); if (p45) { cum = p45.pay; taxToDate = p45.tax; p45Applied = true; } }
    // Opted out of the police pension: nothing taken, so no tax relief on it either.
    const pensionOut = pensionOptedOut(settings, p.month);
    const pensionRate = svc && !pensionOut ? pensionTierRate(m.annualPensionable) : 0;
    const periodPension = Math.round((m.pensionable * pensionRate + Number.EPSILON)*100)/100;
    // Salary sacrifice (deductions set to come off before tax and NI) lowers
    // the pay both are worked out on, and the amount itself comes off the
    // payslip, so monthNet (and every net figure built from it) is what
    // actually reaches the bank before the person's after-tax deductions.
    // Pension stays on the full pensionable pay.
    const sacrifice = m.base > 0 ? Math.min(deductionsFor(settings, p.month).before, m.base - periodPension) : 0;
    const niBase = m.base - sacrifice;
    const monthBaseTaxable = m.base - periodPension - sacrifice;
    let cumBase = cum + monthBaseTaxable;   // salary is taxed first, net of pension
    // How the salary, London Weighting and London Allowance would each take
    // home if they were the only pay this tax year: the salary first, then
    // London Weighting on top of it, then London Allowance. Each takes its own
    // share of the pension (London Allowance isn't pensionable), the tax its
    // slice adds month by month, and the NI it adds to the month. These set
    // how the month's real non-overtime take-home is shared out below.
    const salaryPension = Math.round((m.salary * pensionRate + Number.EPSILON)*100)/100;
    const lwPension = periodPension - salaryPension;
    let running = 0;
    const baseTD = [m.salary - salaryPension, m.lw - lwPension, m.la].map((x,k)=>{
      baseCum[k] += x; running += baseCum[k];
      return payeTaxToDate(running, taxMonth);
    });
    // The tax each layer adds this month: its layer's month tax less the one below.
    const sliceTax = baseTD.map((td,k)=>(td - baseTax[k]) - (k ? baseTD[k-1] - baseTax[k-1] : 0));
    baseTax = baseTD;
    const salaryAlone = m.salary - salaryPension - sliceTax[0] - payeNI(m.salary);
    const lwAlone = m.lw - lwPension - sliceTax[1] - (payeNI(m.salary + m.lw) - payeNI(m.salary));
    const laAlone = m.la - sliceTax[2] - (payeNI(m.base) - payeNI(m.salary + m.lw));
    const { ot:claimedOt=0, pa=0, parts=[], imported=0 } = prevForce ? {} : (money[i] || {});
    // Overtime already paid before the person started logging shifts (see
    // importedShares) is taxed like overtime, ahead of the month's claims.
    const ot = claimedOt + imported;
    // The tax code for this pay month (More › Config; 1257L cumulative unless set).
    const tc = taxCodeOn(settings, p.month);
    // Figures to date copied from a real payslip (More › Config) replace the
    // app's own assumption of this pay every month since April: taxable pay
    // before this month is the payslip's to-date figure less this month's
    // taxable pay, and the month's tax is worked out from there as payroll
    // would. Every month after it carries on from the payslip's figures.
    const ytd = ytdFor(settings, p.month);
    if (ytd) {
      cum = ytd.taxable - (monthBaseTaxable + ot + pa);
      cumBase = cum + monthBaseTaxable;
      taxToDate = tc.basis === 'month1' || taxMonth === 1 ? 0 : taxToDateFor(cum, taxMonth - 1, tc.info);
    }
    const cumPrev = cum;
    let paidBefore = taxToDate;
    // Student loan(s) being repaid this month (More › Monthly deductions);
    // a previous force's months were theirs to deduct.
    const slPlan = prevForce ? { plan:'none', pg:false } : slPlanOn(settings, p.month);
    const fns = monthTaxFns({ taxMonth, cumPrev, paidBefore, taxInfo: tc.info, taxBasis: tc.basis, slPlan, payDate });
    const otResult = paySlice(fns, cumBase, ot, niBase);
    const paResult = paySlice(fns, cumBase+ot, pa, niBase+ot);
    cum = cumBase + ot + pa;
    // The whole payslip for the month: salary and allowances plus overtime/PA.
    const monthGross = m.base + ot + pa;
    let monthTax = fns.tax(cum) - paidBefore;
    // K codes: tax in a month can't be more than half that month's pay.
    if (tc.info.type === 'K') monthTax = Math.min(monthTax, Math.floor((cum - cumPrev) * 0.5 * 100) / 100);
    // The payslip's tax to date is what was really paid, whatever the
    // app's estimate of the months before it.
    if (ytd) paidBefore = ytd.tax - monthTax;
    taxToDate = paidBefore + monthTax;
    const monthNI = payeNI(monthGross - sacrifice);
    // Student loan comes off the same pay NI is worked out on.
    const slParts = payeSL(monthGross - sacrifice, slPlan, payDate);
    const monthSL = slParts.total;
    const monthNet = monthGross - periodPension - monthTax - monthNI - monthSL - sacrifice;
    // The month's take-home that isn't overtime or PA, shared between the
    // salary, London Weighting and London Allowance in proportion to the
    // above. With no overtime that's exactly their own figures; with heavy
    // overtime it also carries tax payroll hands back from earlier months,
    // so the three plus overtime and PA always add up to the payslip.
    const baseReal = monthNet - otResult.net - paResult.net;
    const aloneSum = salaryAlone + lwAlone + laAlone;
    const share = x => aloneSum > 0 ? Math.round(baseReal * x / aloneSum * 100)/100 : x;
    const salaryNet = share(salaryAlone), lwNet = share(lwAlone);
    const laNet = aloneSum > 0 ? baseReal - salaryNet - lwNet : laAlone;
    return {
      month:p.month, start:p.start, end:p.end, payDate, taxMonth, prevForce,
      baseAmt:m.base, niBase, sacrifice, salary:m.salary, salaryNet, lw:m.lw, lwNet, la:m.la, laNet,
      pensionablePayThisPeriod:m.pensionable, pensionRate, periodPension, pensionOut,
      ot, pa, otResult, paResult, imported,
      combinedGross: ot+pa, combinedNet: otResult.net+paResult.net,
      cumBase, cumAfter: cum, parts, cumPrev, paidBefore,
      taxCode: tc.label, taxInfo: tc.info, taxBasis: tc.basis, laParts: m.laParts,
      monthGross, monthTax, monthNI, monthSL, slParts, slPlan, monthNet, taxToDate,
    };
  });
};

// "Overtime already paid" (More › Config): one gross figure for paydays
// already gone this tax year, for someone starting the app part-way through
// who'd rather not backdate every claim. It's spread evenly across the
// paydays it covers (April pay up to `upTo`), so tax and NI are charged
// month by month as payroll would have. `settings.paidImport` is
// { taxYear, gross, amount, basis:'gross'|'net', upTo } — `gross` is the
// figure used; for a net amount it's worked out once when saved.
export const importedShares = (periods, settings) => {
  const imp = settings && settings.paidImport;
  const out = periods.map(()=>0);
  if (!imp || !(imp.gross > 0) || !imp.upTo || !periods.length) return out;
  if (Number(payDateOf(periods[0]).slice(0,4)) !== Number(imp.taxYear)) return out;
  const idx = periods.map((p,i)=>payDateOf(p) <= imp.upTo ? i : -1).filter(i=>i>=0);
  if (!idx.length) return out;
  const pennies = Math.round(imp.gross*100);
  const each = Math.floor(pennies/idx.length);
  idx.forEach((i,k)=>{ out[i] = (each + (k===idx.length-1 ? pennies - each*idx.length : 0))/100; });
  return out;
};

// The gross that takes home `net` when spread over the paydays up to `upTo`
// on top of everything else logged — so a figure read off the bank
// statements can be entered as net.
export const grossForImportedNet = ({ periods, entries, settings, net, upTo, taxYear }) => {
  const base = { ...settings, paidImport: null };
  const months = buildPayYear({ periods, entries, settings: base });
  const inRange = (pb) => pb.payDate <= upTo;
  const netOf = list => list.filter(inRange).reduce((s,pb)=>s+pb.monthNet,0);
  const baseNet = netOf(months);
  const netWith = g => netOf(buildPayYear({ periods, entries, settings: { ...base, paidImport: { taxYear, gross:g, upTo } } })) - baseNet;
  let lo = net, hi = net*3 + 100;
  for (let k=0; k<50 && hi-lo>0.004; k++) { const mid=(lo+hi)/2; if (netWith(mid) < net) lo = mid; else hi = mid; }
  return Math.round(hi*100)/100;
};

// All twelve pay months of one pay year, from the claims logged.
export const buildPayYear = ({ periods, entries, settings, svcData }) => {
  const partsBy = periods.map(()=>[]);
  entries.forEach(e=>claimedParts(e, settings).forEach(part=>{
    const i = periods.findIndex(p=>part.date>=p.start&&part.date<=p.end);
    if (i>=0) partsBy[i].push(part);
  }));
  const money = partsBy.map(list=>{
    const parts = list.sort((a,b)=>a.entry.date.localeCompare(b.entry.date) || String(a.entry.id).localeCompare(String(b.entry.id)) || (a.kind==='ot'?-1:1));
    return { parts, ot: parts.filter(x=>x.kind==='ot').reduce((s,x)=>s+x.amount,0), pa: parts.filter(x=>x.kind==='pa').reduce((s,x)=>s+x.amount,0) };
  });
  importedShares(periods, settings).forEach((amt,i)=>{ money[i].imported = amt; });
  return runPayYear({ periods, settings, svcData, money });
};

// Each claimed part's share of its pay month's take-home, stacked in date
// order, so the shares always add up exactly to the month's net.
export const partNets = pb => {
  let prior = pb.imported || 0;   // imported overtime stacks first
  return pb.parts.map(part=>{
    const cumBefore = pb.cumBase + prior;
    const r = paySlice(fnsOf(pb), cumBefore, part.amount, (pb.niBase ?? pb.baseAmt) + prior);
    prior += part.amount;
    return { part, net:r.net, tax:r.tax, ni:r.ni, sl:r.sl, rate:r.rate, bandName:r.bandName, cumBefore };
  });
};

// What one entry adds to take-home. A saved, claimed shift shows its share
// of its pay month's net (see partNets), so a month's shifts add up to the
// month. A shift not yet claimed — or an edit being previewed — shows the
// difference it would make to the month's net: claimed parts in the month
// they landed in, unclaimed parts in the month they'd land in if claimed
// now (or on the shift date, for a future shift). `lookup(date)` returns the pay month record for a date, in
// any pay year. `exclude` is the saved copy of an entry being edited, so
// its current contribution isn't counted twice.
export const entryNet = ({ e, settings, today, lookup, exclude=null }) => {
  const c = calcEntry(e, settings);
  const pending = e.date > today ? e.date : today;
  const adds = [];
  if (c.h1+c.h2+c.h3 > 0 && c.ot > 0) adds.push({ kind:'ot', amount:c.ot, date: isOtSubmitted(e) ? effectiveOtDate(e) : pending });
  if (c.pa > 0) adds.push({ kind:'pa', amount:c.pa, date: isPaSubmitted(e) ? paPayDate(e) : paPayDateFor(pending) });
  // The saved copy's claimed parts, if they're counted in a month already
  // (matched by id, so a new shift being previewed removes nothing).
  const saved = exclude || e;
  const removes = claimedParts(saved, settings).map(p=>({ kind:p.kind, amount:p.amount, date:p.date }));

  const byMonth = new Map();
  const touch = (date, kind, amount, sign) => {
    const pb = lookup(date);
    if (!pb) return;
    if (sign<0 && !pb.parts.some(p=>p.kind===kind && p.entry.id===saved.id)) return;
    const key = pb.month;
    const rec = byMonth.get(key) || { pb, remove:{ot:0,pa:0}, add:{ot:0,pa:0}, has:false };
    if (sign<0) rec.remove[kind] += amount; else { rec.add[kind] += amount; rec.has = true; }
    byMonth.set(key, rec);
  };
  removes.forEach(r=>touch(r.date, r.kind, r.amount, -1));
  adds.forEach(a=>touch(a.date, a.kind, a.amount, +1));

  let net = 0;
  byMonth.forEach(({ pb, remove, add, has })=>{
    if (!has) return;
    // A saved shift that's already counted in this month shows its share of
    // the month's take-home, so the shifts in a month add up to its net.
    if (!exclude) {
      const shares = partNets(pb).filter(sh=>sh.part.entry.id===e.id);
      const countedOt = shares.filter(sh=>sh.part.kind==='ot').reduce((s,sh)=>s+sh.part.amount,0);
      const countedPa = shares.filter(sh=>sh.part.kind==='pa').reduce((s,sh)=>s+sh.part.amount,0);
      if (shares.length && Math.abs(countedOt-add.ot)<0.005 && Math.abs(countedPa-add.pa)<0.005) {
        net += shares.reduce((s,sh)=>s+sh.net,0);
        return;
      }
    }
    // Otherwise (not claimed yet, or an edit being previewed): the
    // difference it would make to the month's net.
    const ot0 = Math.max(0, pb.ot - remove.ot), pa0 = Math.max(0, pb.pa - remove.pa);
    net += periodNet(pb, ot0+add.ot, pa0+add.pa) - periodNet(pb, ot0, pa0);
  });
  return net;
};
