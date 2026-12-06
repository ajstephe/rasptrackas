import { describe, it, expect } from 'vitest';
import { buildPayYear, payDateOf, monthlyPay, entryNet, partNets, periodNet } from './payroll.js';
import { generateFYPeriods } from './payPeriods.js';
import { PAY_RATES } from './payRates.js';
import { pensionTierRate, payeNI } from './tax.js';

const SETTINGS = { rank:'Constable', service:'PC 4' };
const SVC = PAY_RATES.Constable['PC 4'];
const PERIODS = generateFYPeriods(2026);
const TODAY = '2026-09-26';

let n = 0;
const shift = (date, o={}) => ({
  id: 's'+(++n), date, reason:'', hours133:'', hours150:'', hours200:'', paRate:'None',
  otRateTier:'hours133', toilHours:'0', takeAs:'pay',
  otSubmitted:true, otSubmittedDate:date, paSubmitted:true, paSubmittedDate:date, ...o,
});
const year = entries => buildPayYear({ periods: PERIODS, entries, settings: SETTINGS, svcData: SVC });
const lookupIn = y => d => y.find(pb=>d>=pb.start&&d<=pb.end) || null;

describe('pay months as PAYE months', () => {
  it('pays on the 20th of the month each pay month is named after', () => {
    expect(payDateOf(PERIODS[0])).toBe('2026-04-20');   // April pay
    expect(payDateOf(PERIODS[11])).toBe('2027-03-19');  // March pay: the 20th is a Saturday
  });

  it('pays on the Friday before when the 20th falls at a weekend, as the confirmed pay run dates do', () => {
    // From the pay run table: paydays and their overtime periods for 2026.
    const confirmed = [
      ['2026-04-20','2026-02-09','2026-03-08'], ['2026-05-20','2026-03-09','2026-04-12'],
      ['2026-06-19','2026-04-13','2026-05-10'], ['2026-07-20','2026-05-11','2026-06-07'],
      ['2026-08-20','2026-06-08','2026-07-12'], ['2026-09-18','2026-07-13','2026-08-09'],
      ['2026-10-20','2026-08-10','2026-09-06'], ['2026-11-20','2026-09-07','2026-10-11'],
      ['2026-12-18','2026-10-12','2026-11-08'], ['2027-01-20','2026-11-09','2026-12-06'],
    ];
    confirmed.forEach(([pay,start,end],i)=>{
      expect(payDateOf(PERIODS[i])).toBe(pay);
      expect([PERIODS[i].start, PERIODS[i].end]).toEqual([start, end]);
    });
    // The two before April 2026 pay, from the end of pay year 2025.
    const prev = generateFYPeriods(2025);
    expect([payDateOf(prev[10]), prev[10].start, prev[10].end]).toEqual(['2026-02-20','2025-12-08','2026-01-11']);
    expect([payDateOf(prev[11]), prev[11].start, prev[11].end]).toEqual(['2026-03-20','2026-01-12','2026-02-08']);
  });

  it('makes April pay tax month 1 and March pay tax month 12', () => {
    const y = year([]);
    expect(y[0].taxMonth).toBe(1);
    expect(y[11].taxMonth).toBe(12);
  });

  it('pays a twelfth of salary each month, at the new rate from September pay', () => {
    const aug = monthlyPay(SVC, '2026-08-20'), sep = monthlyPay(SVC, '2026-09-20');
    expect(aug.salary).toBeCloseTo(SVC.salary.pre/12, 2);   // paid to the penny
    expect(sep.salary).toBeCloseTo(SVC.salary.post/12, 2);
  });

  it('keeps a basic-rate officer at basic-rate deductions on overtime in every month, including the start of the year', () => {
    // A shift claimed in each of the first eight pay months.
    const entries = PERIODS.slice(0,8).map(p=>shift(p.start, { hours133:'4' }));
    year(entries).slice(0,8).forEach(pb=>{
      const deducted = 1 - pb.combinedNet/pb.combinedGross;
      expect(deducted).toBeGreaterThan(0.215);   // 20% tax + at least 2% NI
      expect(deducted).toBeLessThan(0.285);      // 20% tax + 8% NI, give or take payroll's whole-pound rounding
    });
  });
});

describe('salary take-home', () => {
  it('works out the salary net for a payslip with no overtime', () => {
    const pc7 = { rank:'Constable', service:'PC 7 (top)' };
    const plain = buildPayYear({ periods: PERIODS, entries: [], settings: pc7 });
    // April pay: £4,187.92 salary, £581.28 pension (13.88%), £511.60 tax on
    // £2,558 taxable, £251.19 NI.
    expect(plain[0].salaryNet).toBeCloseTo(2843.85, 2);
    expect(plain[6].salaryNet).toBeCloseTo(2941.68, 2);   // after the pay award (£52,014, as on the payslip)
  });

  it('adds up to the payslip take-home even with heavy overtime', () => {
    const pc7 = { rank:'Constable', service:'PC 7 (top)' };
    const busy = buildPayYear({ periods: PERIODS, entries: PERIODS.slice(0,6).map(p=>shift(p.start, { hours150:'60', otRateTier:'hours150', paRate:'PA3' })), settings: pc7 });
    busy.forEach(pb=>expect(pb.salaryNet + pb.lwNet + pb.laNet + pb.otResult.net + pb.paResult.net).toBeCloseTo(pb.monthNet, 2));
  });

  it('splits a no-overtime payslip exactly into salary, London Weighting and London Allowance', () => {
    const pc7 = { rank:'Constable', service:'PC 7 (top)' };
    const y = buildPayYear({ periods: PERIODS, entries: [], settings: pc7 });
    expect(y[0].lwNet).toBeCloseTo(175.54, 2);
    expect(y[0].laNet).toBeCloseTo(390.02, 2);
    y.forEach(pb=>expect(pb.salaryNet + pb.lwNet + pb.laNet).toBeCloseTo(pb.monthNet, 2));
  });
});

describe('pay point changes', () => {
  it('prices shifts and salary by the pay point in force on the date', () => {
    const settings = { rank:'Constable', service:'PC 5', payHistory:[ { from:'', rank:'Constable', service:'PC 4' }, { from:'2026-10-01', rank:'Constable', service:'PC 5' } ] };
    const before = shift('2026-09-09', { hours133:'2' }), after = shift('2026-10-05', { hours133:'2' });
    const y = buildPayYear({ periods: PERIODS, entries:[before, after], settings });
    expect(y[7].parts.find(p=>p.entry===before).amount).toBeCloseTo(2*PAY_RATES.Constable['PC 4'].post.r133, 2);
    expect(y[7].parts.find(p=>p.entry===after).amount).toBeCloseTo(2*PAY_RATES.Constable['PC 5'].post.r133, 2);
    expect(y[5].salary).toBeCloseTo(PAY_RATES.Constable['PC 4'].salary.post/12, 2);   // September pay
    expect(y[6].salary).toBeCloseTo(PAY_RATES.Constable['PC 5'].salary.post/12, 2);   // October pay
  });
});

describe('shift take-home adds up', () => {
  const entries = [
    shift('2026-09-09', { hours133:'2' }),
    shift('2026-09-13', { hours150:'10', otRateTier:'hours150', paRate:'PA1' }),
    shift('2026-09-18', { hours133:'4', paRate:'PA3' }),
    shift('2026-08-12', { hours133:'1', paRate:'PA2', paSubmittedDate:'2026-09-10' }), // PA claimed a month later
  ];
  const y = year(entries);
  const nov = y[7];

  it('splits a month\'s net across its claims so the shares add up exactly', () => {
    const sum = partNets(nov).reduce((s,x)=>s+x.net,0);
    expect(sum).toBeCloseTo(nov.combinedNet, 8);
  });

  it('gives saved shifts nets that add up to their months\' nets', () => {
    const total = entries.reduce((s,e)=>s+entryNet({ e, settings:SETTINGS, today:TODAY, lookup:lookupIn(y) }),0);
    const months = y.reduce((s,pb)=>s+pb.combinedNet,0);
    expect(total).toBeCloseTo(months, 8);
  });

  it('previews a new claimed shift at exactly what it adds once saved', () => {
    const fresh = shift('2026-09-26', { hours133:'2', otSubmittedDate:'2026-09-26' });
    const preview = entryNet({ e: fresh, settings:SETTINGS, today:TODAY, lookup:lookupIn(y) });
    const after = year([...entries, fresh])[7].combinedNet;
    expect(preview).toBeCloseTo(after - nov.combinedNet, 8);
  });

  it('previews an edit without counting the saved copy twice', () => {
    const saved = entries[0];
    const edited = { ...saved, hours133:'3' };
    const preview = entryNet({ e: edited, settings:SETTINGS, today:TODAY, lookup:lookupIn(y), exclude: saved });
    const without = year(entries.filter(x=>x!==saved))[7].combinedNet;
    const after = year([...entries.filter(x=>x!==saved), edited])[7].combinedNet;
    expect(preview).toBeCloseTo(after - without, 8);
  });

  it('never shows an unclaimed shift as tax-free just because its month has nothing else claimed', () => {
    const lone = shift('2026-05-28', { hours200:'4', otRateTier:'hours200', otSubmitted:false, otSubmittedDate:'' });
    const y2 = year([lone]);
    const net = entryNet({ e: lone, settings:SETTINGS, today:TODAY, lookup:lookupIn(y2) });
    expect(net).toBeLessThan(4*SVC.pre.r200*0.8);
  });

  it('has periodNet agree with the month record itself', () => {
    expect(periodNet(nov, nov.ot, nov.pa)).toBeCloseTo(nov.combinedNet, 8);
  });
});

// ── overtime already paid (settings.paidImport) ─────────────────────────────
import { importedShares, grossForImportedNet } from './payroll.js';
import { generateFYPeriods as genFY } from './payPeriods.js';
describe('overtime already paid this tax year', () => {
  const periods = genFY(2026);
  const settings = { rank:'Constable', service:'PC 4' };
  it('spreads the gross evenly over the paydays it covers, to the penny', () => {
    const s = importedShares(periods, { ...settings, paidImport:{ taxYear:2026, gross:1000, amount:1000, basis:'gross', upTo:'2026-06-19' } });
    expect(s.slice(0,3)).toEqual([333.33, 333.33, 333.34]);
    expect(s.slice(3).every(x=>x===0)).toBe(true);
  });
  it('ignores a figure from another tax year', () => {
    const s = importedShares(periods, { ...settings, paidImport:{ taxYear:2025, gross:1000, upTo:'2026-06-19' } });
    expect(s.every(x=>x===0)).toBe(true);
  });
  it('counts towards each covered month as overtime, ahead of claims', () => {
    const year = buildPayYear({ periods, entries:[], settings:{ ...settings, paidImport:{ taxYear:2026, gross:600, amount:600, basis:'gross', upTo:'2026-05-20' } } });
    expect(year[0].imported).toBe(300); expect(year[0].ot).toBe(300);
    expect(year[1].combinedGross).toBe(300); expect(year[2].combinedGross).toBe(0);
  });
  it('works out the gross that takes home a given net', () => {
    const upTo = '2026-07-20';
    const g = grossForImportedNet({ periods, entries:[], settings, net:2000, upTo, taxYear:2026 });
    const withImp = buildPayYear({ periods, entries:[], settings:{ ...settings, paidImport:{ taxYear:2026, gross:g, upTo } } });
    const without = buildPayYear({ periods, entries:[], settings });
    const net = withImp.filter(pb=>pb.payDate<=upTo).reduce((s,pb)=>s+pb.monthNet,0) - without.filter(pb=>pb.payDate<=upTo).reduce((s,pb)=>s+pb.monthNet,0);
    expect(Math.abs(net-2000)).toBeLessThan(0.02);
    expect(g).toBeGreaterThan(2000);
  });
});

// A real Met payslip for November 2026 (pay point £52,014, paid 20 Nov).
describe('November 2026 payslip, line by line', () => {
  const m = monthlyPay({ salary: { pre: 0, post: 52014 } }, '2026-11-20');
  it('salary, London Weighting and London Allowance', () => {
    expect(m.salary).toBe(4334.5);
    expect(m.lw).toBe(271.75);
    expect(m.la).toBe(568.25);                       // 84.25 + 296.50 + 187.50
    expect(Math.round(m.base * 100) / 100).toBe(5174.5);
  });
  it('pension and National Insurance', () => {
    const pension = Math.round(m.pensionable * pensionTierRate(m.annualPensionable) * 100) / 100;
    expect(pension).toBe(639.35);                    // 13.88% of £4,606.25
    expect(payeNI(m.base)).toBe(270.99);
  });
});

// ── Tax codes (More › Config) ────────────────────────────────────────────
import { parseTaxCode, taxCodeOn, taxToDateFor, payeTaxToDate } from './tax.js';

describe('parseTaxCode', () => {
  it('reads the usual codes', () => {
    expect(parseTaxCode('1271L')).toMatchObject({ ok:true, code:'1271L', type:'allowance', n:1271, month1:false });
    expect(parseTaxCode(' 1257l ')).toMatchObject({ ok:true, code:'1257L' });
    expect(parseTaxCode('0T')).toMatchObject({ ok:true, type:'allowance', n:0 });
    expect(parseTaxCode('K475')).toMatchObject({ ok:true, type:'K', n:475 });
    expect(parseTaxCode('BR').type).toBe('BR');
    expect(parseTaxCode('D0').type).toBe('D0');
    expect(parseTaxCode('NT').type).toBe('NT');
    expect(parseTaxCode('C1257L')).toMatchObject({ ok:true, code:'1257L' });
  });
  it('spots month 1 markers', () => {
    expect(parseTaxCode('1257L M1').month1).toBe(true);
    expect(parseTaxCode('1257LX').month1).toBe(true);
    expect(parseTaxCode('1257L W1')).toMatchObject({ ok:true, code:'1257L', month1:true });
  });
  it('turns away Scottish and nonsense codes', () => {
    expect(parseTaxCode('S1257L').ok).toBe(false);
    expect(parseTaxCode('hello').ok).toBe(false);
    expect(parseTaxCode('').ok).toBe(false);
  });
});

describe('taxCodeOn', () => {
  const s = { taxCode: { code:'1257L', basis:'cumulative', changes:[
    { id:'a', from:'October 2026', code:'1257L', basis:'month1' },
    { id:'b', from:'November 2026', code:'1271L', basis:'cumulative' } ] } };
  it('uses the latest change on or before the month', () => {
    expect(taxCodeOn(s, 'September 2026').label).toBe('1257L');
    expect(taxCodeOn(s, 'October 2026').label).toBe('1257L Emergency (Non Cumul.)');
    expect(taxCodeOn(s, 'November 2026').label).toBe('1271L');
    expect(taxCodeOn(s, 'March 2027').label).toBe('1271L');
  });
  it('defaults to 1257L cumulative', () => {
    expect(taxCodeOn({}, 'May 2026').label).toBe('1257L');
  });
});

describe('flat-rate codes', () => {
  it('BR, D0, D1 and NT', () => {
    expect(taxToDateFor(1000.99, 1, parseTaxCode('BR'))).toBe(200);
    expect(taxToDateFor(1000, 3, parseTaxCode('D0'))).toBe(400);
    expect(taxToDateFor(1000, 1, parseTaxCode('D1'))).toBe(450);
    expect(taxToDateFor(5000, 6, parseTaxCode('NT'))).toBe(0);
  });
  it('1257L matches the default everywhere', () => {
    for (const pay of [0, 900, 5000, 40000, 130000]) for (const m of [1, 6, 12])
      expect(taxToDateFor(pay, m, parseTaxCode('1257L'))).toBe(payeTaxToDate(pay, m));
  });
});

describe('a tax code change during the year', () => {
  const base = year([]);
  const withCodes = changes => buildPayYear({ periods: PERIODS, entries: [], settings: { ...SETTINGS, taxCode: { code:'1257L', basis:'cumulative', changes } }, svcData: SVC });
  it('a higher cumulative code refunds the earlier months in the month it starts', () => {
    const y = withCodes([{ id:'b', from:'November 2026', code:'1271L', basis:'cumulative' }]);
    const nov = y.findIndex(pb=>pb.month==='November 2026');
    // £11.67 more free pay a month; 8 months' worth comes back in November.
    expect(y[nov].monthTax).toBeLessThan(base[nov].monthTax - 15);
    expect(y[nov+1].monthTax).toBeLessThan(base[nov+1].monthTax);
    expect(y[nov+1].monthTax).toBeGreaterThan(base[nov+1].monthTax - 5);
    expect(y[nov].taxCode).toBe('1271L');
    // Earlier months untouched.
    expect(y.slice(0, nov).map(pb=>pb.monthTax)).toEqual(base.slice(0, nov).map(pb=>pb.monthTax));
  });
  it('month 1 taxes the month on its own, then cumulative catches up', () => {
    const y = withCodes([{ id:'a', from:'October 2026', code:'1257L', basis:'month1' }, { id:'b', from:'November 2026', code:'1257L', basis:'cumulative' }]);
    const oct = y.findIndex(pb=>pb.month==='October 2026');
    expect(y[oct].taxCode).toBe('1257L Emergency (Non Cumul.)');
    expect(y[oct].monthTax).toBeCloseTo(taxToDateFor(y[oct].cumAfter - y[oct].cumPrev, 1, parseTaxCode('1257L')), 2);
    // By the end of the year the total is what cumulative would have charged.
    const total = a => a.reduce((s,pb)=>s+pb.monthTax,0);
    expect(total(y)).toBeCloseTo(total(base), 2);
  });
  it('a month 1 code all year gives the same tax for steady pay', () => {
    const y = withCodes([{ id:'a', from:'April 2026', code:'1257L', basis:'month1' }]);
    y.forEach((pb,i)=>expect(Math.abs(pb.monthTax - base[i].monthTax)).toBeLessThan(5));
  });
  it('K codes cap the tax at half the month', () => {
    const y = withCodes([{ id:'k', from:'April 2026', code:'K9999', basis:'cumulative' }]);
    y.forEach(pb=>expect(pb.monthTax).toBeLessThanOrEqual((pb.cumAfter - pb.cumPrev)/2 + 0.01));
  });
});

describe('PC 7 after the pay award', () => {
  it('basic salary is £4,334.50 a month, as on the payslip', () => {
    expect(monthlyPay(PAY_RATES.Constable['PC 7 (top)'], '2026-11-20').salary).toBe(4334.5);
  });
});

describe('figures to date from a real payslip', () => {
  // PC 7: salary alone reaches the 40% band by November.
  const PC7 = { rank:'Constable', service:'PC 7 (top)' }, SVC7 = PAY_RATES.Constable['PC 7 (top)'];
  const withYtd = payslipYtd => buildPayYear({ periods: PERIODS, entries: [], settings: { ...PC7, payslipYtd }, svcData: SVC7 });
  const base = withYtd(undefined);
  const nov = base.findIndex(pb=>pb.month==='November 2026');
  it("the app's own figures change nothing", () => {
    const y = withYtd({ month:'November 2026', taxable: base[nov].cumAfter, tax: base[nov].taxToDate });
    expect(y.map(pb=>pb.monthTax)).toEqual(base.map(pb=>pb.monthTax));
  });
  it('lower pay to date means less of the month taxed at 40%', () => {
    const taxable = base[nov].cumAfter - 3000;
    const tax = taxToDateFor(taxable, 8, parseTaxCode('1257L'));
    const y = withYtd({ month:'November 2026', taxable, tax });
    const monthTaxable = base[nov].cumAfter - base[nov].cumPrev;
    expect(y[nov].monthTax).toBeCloseTo(tax - taxToDateFor(taxable - monthTaxable, 7, parseTaxCode('1257L')), 2);
    expect(y[nov].monthTax).toBeLessThan(base[nov].monthTax);
    expect(y[nov].taxToDate).toBeCloseTo(tax, 2);
    expect(y[nov].cumAfter).toBeCloseTo(taxable, 2);
    // Later months carry on from the payslip's figures.
    expect(y[nov+1].cumPrev).toBeCloseTo(taxable, 2);
    expect(y[nov+1].paidBefore).toBeCloseTo(tax, 2);
    // Earlier months are left as they were.
    expect(y.slice(0, nov).map(pb=>pb.monthTax)).toEqual(base.slice(0, nov).map(pb=>pb.monthTax));
    // By March the year's tax is what's due on the whole year's pay.
    expect(y[11].taxToDate).toBeCloseTo(taxToDateFor(y[11].cumAfter, 12, parseTaxCode('1257L')), 2);
  });
  it('a different month is ignored', () => {
    const y = withYtd({ month:'November 2025', taxable: 1, tax: 1 });
    expect(y.map(pb=>pb.monthTax)).toEqual(base.map(pb=>pb.monthTax));
  });
});

describe('moved forces this tax year (P45)', () => {
  const PC7 = { rank:'Constable', service:'PC 7 (top)' }, SVC7 = PAY_RATES.Constable['PC 7 (top)'];
  const run = extra => buildPayYear({ periods: PERIODS, entries: [], settings: { ...PC7, ...extra }, svcData: SVC7 });
  const fm = { on:true, leaving:'2026-09-20', pay:27500, tax:4800 };
  const base = run({});
  const y = run({ forceMove: fm });
  const sep = y.findIndex(pb=>pb.month==='September 2026'), oct = sep+1;
  it('months paid on or before the leaving date belong to the previous force', () => {
    y.slice(0, sep+1).forEach(pb => { expect(pb.prevForce).toBe(true); expect(pb.monthGross).toBe(0); expect(pb.monthTax).toBe(0); expect(pb.monthNI).toBe(0); });
    expect(y[oct].prevForce).toBe(false);
  });
  it('the first month here starts from the P45 pay and tax', () => {
    expect(y[oct].cumPrev).toBeCloseTo(27500, 2);
    expect(y[oct].paidBefore).toBeCloseTo(4800, 2);
    expect(y[oct].monthGross).toBeCloseTo(base[oct].monthGross, 2);
  });
  it('payslip This Emp figures have the P45 added', () => {
    const z = run({ forceMove: fm, payslipYtd: { month:'November 2026', taxable:10000, tax:2000 } });
    const nov = oct+1;
    expect(z[nov].cumAfter).toBeCloseTo(37500, 2);
    expect(z[nov].taxToDate).toBeCloseTo(6800, 2);
  });
  it('switched off, nothing changes', () => {
    expect(run({ forceMove: { ...fm, on:false } }).map(pb=>pb.monthTax)).toEqual(base.map(pb=>pb.monthTax));
  });
});

import { p45ForTaxYear } from './forceMove.js';
describe('p45ForTaxYear', () => {
  const s = { forceMove:{ on:true, leaving:'2026-09-20', pay:27500, tax:4800 } };
  it('counts in the tax year of the leaving date only', () => {
    expect(p45ForTaxYear(s, '2026-04-06')).toEqual({ pay:27500, tax:4800, leaving:'2026-09-20' });
    expect(p45ForTaxYear(s, '2027-04-06')).toBeNull();
    expect(p45ForTaxYear({ forceMove:{ ...s.forceMove, on:false } }, '2026-04-06')).toBeNull();
  });
});

describe('police pension opt-out', () => {
  const run = s => buildPayYear({ periods: PERIODS, entries: [], settings: { ...SETTINGS, ...s }, svcData: SVC });
  const base = run({});

  it('takes no pension, and taxes the pension pay instead, from the month they opt out', () => {
    const y = run({ pensionOptOut: [{ from: 'December 2026', out: true }] });
    const dec = PERIODS.findIndex(p => p.month === 'December 2026');
    // Months before keep the pension.
    expect(y[dec-1].periodPension).toBeCloseTo(base[dec-1].periodPension, 2);
    expect(y[dec-1].monthNet).toBeCloseTo(base[dec-1].monthNet, 2);
    // From December: no pension, more tax, same NI, more take-home.
    const pen = base[dec].periodPension;
    expect(pen).toBeGreaterThan(100);
    expect(y[dec].periodPension).toBe(0);
    expect(y[dec].pensionOut).toBe(true);
    expect(y[dec].monthNI).toBeCloseTo(base[dec].monthNI, 2);
    expect(y[dec].monthTax - base[dec].monthTax).toBeCloseTo(pen * 0.2, 0);
    expect(y[dec].monthNet - base[dec].monthNet).toBeCloseTo(pen * 0.8, 0);
  });

  it('puts the pension back from the month they opt back in', () => {
    const y = run({ pensionOptOut: [{ from: 'March 2027', out: false }, { from: 'December 2026', out: true }] });
    const mar = PERIODS.findIndex(p => p.month === 'March 2027');
    expect(y[mar-1].periodPension).toBe(0);
    expect(y[mar].periodPension).toBeCloseTo(base[mar].periodPension, 2);
  });

  it('opting out from before this pay year takes no pension all year', () => {
    const y = run({ pensionOptOut: [{ from: 'June 2025', out: true }] });
    y.forEach(pb => expect(pb.periodPension).toBe(0));
  });
});

describe('P45 when leaving before the April payday', () => {
  const run = s => buildPayYear({ periods: PERIODS, entries: [], settings: { ...SETTINGS, ...s }, svcData: SVC });
  it('counts the P45 from April, even though no month was paid by the old force', () => {
    const base = run({});
    const y = run({ forceMove: { on:true, leaving:'2026-04-15', pay:3000, tax:400 } });
    const total = a => a.reduce((s,pb)=>s+pb.monthTax,0);
    // 3,000 more taxable pay at 20%, less the 400 already paid on the P45.
    expect(total(y) - total(base)).toBeCloseTo(3000*0.2 - 400, 0);
  });
});
