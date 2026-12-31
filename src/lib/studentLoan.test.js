import { describe, it, expect } from 'vitest';
import { payeSL, slPlanOn, thresholdsFor, monthlyThreshold, slPlanLabel } from './studentLoan.js';
import { buildPayYear, partNets } from './payroll.js';
import { generateFYPeriods } from './payPeriods.js';
import { PAY_RATES } from './payRates.js';
import { migrateSettings } from './migrations.js';

const P2 = { plan:'2', pg:false };

describe('student loan on a month of pay', () => {
  it('takes 9% of pay over the Plan 2 monthly threshold, rounded down to the pound', () => {
    // 2026/27 Plan 2: £29,385 a year, £2,448.75 a month.
    expect(monthlyThreshold(29385)).toBe(2448.75);
    expect(payeSL(4400, P2, '2027-02-19')).toEqual({ plan:175, pg:0, total:175 });   // 9% of 1,951.25 = 175.61
    expect(payeSL(3600, P2, '2027-02-19').total).toBe(103);
  });

  it('takes nothing at or under the threshold', () => {
    expect(payeSL(2448.75, P2, '2026-06-19').total).toBe(0);
    expect(payeSL(1000, P2, '2026-06-19').total).toBe(0);
  });

  it('uses each tax year\u2019s threshold', () => {
    expect(thresholdsFor('2026-03-20')['2']).toBe(28470);   // March 2026 pay is 2025/26
    expect(thresholdsFor('2026-04-20')['2']).toBe(29385);
    expect(thresholdsFor('2031-04-20')['2']).toBe(29385);   // later years use the latest known
    // April 2027 pay switches to 2027/28 on its own.
    expect(thresholdsFor('2027-03-19')['1']).toBe(26900);
    expect(thresholdsFor('2027-04-20')['1']).toBe(28005);
    expect(thresholdsFor('2027-04-20')['5']).toBe(26025);
    expect(payeSL(3000, P2, '2026-03-20').total).toBe(56);   // 9% of (3000 − 2372.50) = 56.47
  });

  it('works out a plan and a postgraduate loan separately and adds them', () => {
    const s = { plan:'1', pg:true };
    // Plan 1 2026/27: £2,241.66 a month at 9%; postgraduate £1,750 at 6%.
    expect(payeSL(3000, s, '2026-06-19')).toEqual({ plan:68, pg:75, total:143 });
    expect(payeSL(3000, { plan:'none', pg:true }, '2026-06-19').total).toBe(75);
  });

  it('has no Plan 5 repayments before April 2026', () => {
    expect(payeSL(4000, { plan:'5', pg:false }, '2026-03-20').total).toBe(0);
    expect(payeSL(4000, { plan:'5', pg:false }, '2026-04-20').total).toBe(172);   // 9% of (4000 − 2083.33) = 172.50
  });
});

describe('student loan timeline', () => {
  const settings = { studentLoan: [{ from:'April 2026', plan:'2', pg:false }, { from:'September 2027', plan:'none', pg:false }] };
  it('uses the latest change on or before the pay month', () => {
    expect(slPlanOn(settings, 'March 2026')).toEqual({ plan:'none', pg:false });
    expect(slPlanOn(settings, 'April 2026')).toEqual(P2);
    expect(slPlanOn(settings, 'August 2027')).toEqual(P2);
    expect(slPlanOn(settings, 'September 2027')).toEqual({ plan:'none', pg:false });
  });
  it('is none with nothing set', () => {
    expect(slPlanOn({}, 'April 2026')).toEqual({ plan:'none', pg:false });
    expect(slPlanLabel({ plan:'1', pg:true })).toBe('Plan 1 + Postgraduate');
  });
  it('keeps only valid changes when settings are loaded', () => {
    const out = migrateSettings({ rank:'Constable', service:'PC 4', studentLoan:[{ from:'April 2026', plan:'2', pg:false }, { from:'junk', plan:'2' }, { from:'May 2026', plan:'9' }, 'x'] });
    expect(out.studentLoan).toEqual([{ from:'April 2026', plan:'2', pg:false }, { from:'May 2026', plan:'none', pg:false }]);
    expect(migrateSettings({ rank:'Constable', service:'PC 4' }).studentLoan).toBeUndefined();
  });
});

describe('student loan in the pay year', () => {
  const PERIODS = generateFYPeriods(2026);
  const SVC = PAY_RATES.Constable['PC 4'];
  const shift = (date) => ({ id:'x'+date, date, reason:'', hours133:'20', hours150:'', hours200:'', paRate:'None',
    otRateTier:'hours133', toilHours:'0', takeAs:'pay', otSubmitted:true, otSubmittedDate:date, paSubmitted:true, paSubmittedDate:date });
  const run = (extra, entries=[]) => buildPayYear({ periods: PERIODS, entries, settings: { rank:'Constable', service:'PC 4', ...extra }, svcData: SVC });

  it('changes nothing for someone with no student loan', () => {
    const a = run({}), b = run({ studentLoan: [{ from:'April 2026', plan:'none', pg:false }] });
    expect(b.map(pb=>pb.monthNet)).toEqual(a.map(pb=>pb.monthNet));
    expect(a.every(pb=>pb.monthSL===0)).toBe(true);
  });

  it('takes it off the month\u2019s net, on pay after salary sacrifice', () => {
    const none = run({}), sl = run({ studentLoan: [{ from:'April 2026', plan:'2', pg:false }] });
    const pb = sl[3];
    const expected = Math.floor(0.09 * (pb.monthGross - pb.sacrifice - 2448.75));
    expect(pb.monthSL).toBe(expected);
    expect(pb.monthNet).toBeCloseTo(none[3].monthNet - expected, 2);
  });

  it('takes 9% more from overtime, and the shares still add up to the month', () => {
    const entries = [shift('2026-05-20')];
    const none = run({}, entries), sl = run({ studentLoan: [{ from:'April 2026', plan:'2', pg:false }] }, entries);
    const i = sl.findIndex(pb=>pb.ot>0);
    const sh = partNets(sl[i])[0], sh0 = partNets(none[i])[0];
    expect(sh.sl).toBeGreaterThan(0);
    expect(Math.abs(sh.sl - 0.09 * sh.part.amount)).toBeLessThanOrEqual(1);
    expect(sh.net).toBeCloseTo(sh0.net - sh.sl, 2);
  });

  it('stops from the month it\u2019s paid off', () => {
    const sl = run({ studentLoan: [{ from:'April 2026', plan:'2', pg:false }, { from:'October 2026', plan:'none', pg:false }] });
    expect(sl[5].monthSL).toBeGreaterThan(0);   // September
    expect(sl[6].monthSL).toBe(0);              // October
  });
});
