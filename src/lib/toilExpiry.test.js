import { describe, it, expect } from 'vitest';
import { addMonthsISO, payMonthForDate, toilExpiry } from './toilExpiry.js';

describe('addMonthsISO', () => {
  it('moves three months on, keeping the day', () => expect(addMonthsISO('2027-02-01', 3)).toBe('2027-05-01'));
  it('uses the last day when the month is shorter', () => expect(addMonthsISO('2026-11-30', 3)).toBe('2027-02-28'));
  it('crosses the year', () => expect(addMonthsISO('2026-12-15', 3)).toBe('2027-03-15'));
});

describe('payMonthForDate', () => {
  it('finds the pay month whose overtime period holds the date', () => {
    expect(payMonthForDate('2026-11-20')).toBe('January 2027');   // 9 Nov – 6 Dec is January pay
  });
});

describe('toilExpiry', () => {
  const today = '2026-12-01';
  it('pays out what is left once three months have passed', () => {
    const [b] = toilExpiry({ earned: [{ id: 'a', date: '2026-08-01', hours: 4, ratePerHour: 20 }], taken: [], today });
    expect(b.status).toBe('expired');
    expect(b.expiresOn).toBe('2026-11-01');
    expect(b.expiredHours).toBe(4);
    expect(b.paid).toBe(80);
    expect(b.paidIn).toBe('December 2026');
  });
  it('uses the oldest TOIL first when some is taken', () => {
    const r = toilExpiry({ earned: [
      { id: 'a', date: '2026-08-01', hours: 4, ratePerHour: 20 },
      { id: 'b', date: '2026-10-01', hours: 4, ratePerHour: 20 },
    ], taken: [{ id: 't', date: '2026-09-01', hours: 3 }], today });
    expect(r[0].used).toBe(3);
    expect(r[0].expiredHours).toBe(1);
    expect(r[1].status).toBe('active');
    expect(r[1].left).toBe(4);
  });
  it('lets TOIL be taken on its last day', () => {
    const [b] = toilExpiry({ earned: [{ id: 'a', date: '2026-08-01', hours: 4, ratePerHour: 20 }], taken: [{ id: 't', date: '2026-11-01', hours: 4 }], today });
    expect(b.status).toBe('used');
    expect(b.expiredHours).toBe(0);
  });
  it('does not take from TOIL that has already expired', () => {
    const r = toilExpiry({ earned: [
      { id: 'a', date: '2026-07-01', hours: 4, ratePerHour: 20 },
      { id: 'b', date: '2026-10-10', hours: 4, ratePerHour: 20 },
    ], taken: [{ id: 't', date: '2026-10-20', hours: 2 }], today });
    expect(r[0].expiredHours).toBe(4);
    expect(r[1].left).toBe(2);
  });
});

import { toilBatchesFor, expiredToilPayEntries } from './toilExpiry.js';
import { buildPayYear } from './payroll.js';
import { calcEntry, isOtSubmitted, effectiveOtDate } from './calc.js';
import { generateFYPeriods } from './payPeriods.js';
import { RATE_TIER_MULT, getRates } from './payRates.js';

describe('expired TOIL in pay', () => {
  const settings = { rank:'Constable', service:'PC 4' };
  const shift = { id:'s1', date:'2026-07-20', reason:'Late job', hours133:'3', hours150:'', hours200:'', paRate:'None', otRateTier:'hours133', toilHours:'3', takeAs:'toil', otSubmitted:true, otSubmittedDate:'2026-07-21', paSubmitted:true, paSubmittedDate:'2026-07-21' };
  const batches = toilBatchesFor({ entries:[shift], toilTaken:[{ id:'t', date:'2026-08-01', hours:'1' }], today:'2026-12-01',
    calc: e => calcEntry(e, settings), isSubmitted: isOtSubmitted, bankedOn: effectiveOtDate, mult: RATE_TIER_MULT });
  it('banks 3h at 1.33x as 4h, expires three months after it was submitted, less what was taken', () => {
    expect(batches[0].hours).toBeCloseTo(4, 6);
    expect(batches[0].expiresOn).toBe('2026-10-21');
    expect(batches[0].expiredHours).toBeCloseTo(3, 6);
  });
  it('pays the expired hours at the 1.33x rate in the pay month they expire in', () => {
    const extra = expiredToilPayEntries(batches, RATE_TIER_MULT);
    expect(extra).toHaveLength(1);
    const periods = generateFYPeriods(2026);
    const base = buildPayYear({ periods, entries:[shift], settings });
    const y = buildPayYear({ periods, entries:[shift, ...extra], settings });
    const i = periods.findIndex(p => '2026-10-21' >= p.start && '2026-10-21' <= p.end);
    const r133 = getRates('Constable','PC 4','2026-07-20').r133;
    // 3 banked hours left = 2.25h worked at 1.33x.
    expect(y[i].monthGross - base[i].monthGross).toBeCloseTo(Math.round(2.25 * r133 * 100) / 100, 2);
    y.forEach((pb, k) => { if (k !== i) expect(pb.monthGross).toBeCloseTo(base[k].monthGross, 2); });
  });
});

describe('TOIL booked for the future', () => {
  it('cannot come from TOIL that will have expired by then, so the expiry still shows', () => {
    const [b] = toilExpiry({ earned: [{ id: 'a', date: '2026-09-01', hours: 8, ratePerHour: 20 }], taken: [{ id: 't', date: '2027-01-10', hours: 8 }], today: '2026-11-20' });
    expect(b.status).toBe('active');
    expect(b.left).toBe(8);
    expect(b.expiresOn).toBe('2026-12-01');
  });
  it('is taken from a batch that is still valid on that day', () => {
    const [b] = toilExpiry({ earned: [{ id: 'a', date: '2026-09-01', hours: 8, ratePerHour: 20 }], taken: [{ id: 't', date: '2026-11-25', hours: 3 }], today: '2026-11-20' });
    expect(b.status).toBe('active');
    expect(b.left).toBe(5);
  });
});
