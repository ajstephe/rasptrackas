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
