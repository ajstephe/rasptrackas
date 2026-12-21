import { describe, it, expect } from 'vitest';
import {
  calcEntry, isOtSubmitted, isPaSubmitted,
  effectiveOtDate, effectivePaDate, periodIdxForDate, crossPeriodInfo, paPayPeriodFor, paPayDate, paWindowFor,
} from './calc.js';
import { PAY_PERIODS, RATE_CHANGE_DATE } from './payPeriods.js';
import { getRates } from './payRates.js';

const SETTINGS = { rank:'Constable', service:'PC 1' };

// A minimal valid entry, overridable per test — mirrors blankForm's shape
// in App.jsx closely enough for calcEntry's purposes.
const baseEntry = (overrides={}) => ({
  date: '2026-08-15',
  hours133: '', hours150: '', hours200: '',
  paRate: 'None',
  otRateTier: null,
  toilHours: '',
  takeAs: 'pay',
  otSubmitted: true,
  paSubmitted: true,
  otSubmittedDate: '',
  paSubmittedDate: '',
  ...overrides,
});

describe('calcEntry', () => {
  it('computes gross overtime pay using the rate for the entry\'s own date', () => {
    const rates = getRates(SETTINGS.rank, SETTINGS.service, '2026-08-15'); // pre-rise
    const e = baseEntry({ hours133: '4' });
    const c = calcEntry(e, SETTINGS);
    expect(c.h1).toBe(4);
    expect(c.ot1).toBeCloseTo(4 * rates.r133, 6);
    expect(c.gross).toBeCloseTo(4 * rates.r133, 6);
  });

  it('picks the post-rise rate for a date on/after the rate-change date', () => {
    const preRates = getRates(SETTINGS.rank, SETTINGS.service, '2026-08-15');
    const postRates = getRates(SETTINGS.rank, SETTINGS.service, RATE_CHANGE_DATE);
    expect(postRates.r133).not.toBeCloseTo(preRates.r133, 6);
    const e = baseEntry({ date: RATE_CHANGE_DATE, hours133: '1' });
    const c = calcEntry(e, SETTINGS);
    expect(c.ot1).toBeCloseTo(postRates.r133, 6);
  });

  it('sums all three overtime tiers into one gross figure, each rounded to the penny', () => {
    const rates = getRates(SETTINGS.rank, SETTINGS.service, '2026-08-15');
    const e = baseEntry({ hours133:'2', hours150:'1', hours200:'0.5' });
    const c = calcEntry(e, SETTINGS);
    const pence = x => Math.round(x*100)/100;
    expect(c.gross).toBeCloseTo(pence(2*rates.r133) + pence(1*rates.r150) + pence(0.5*rates.r200), 6);
  });

  it('rounds each rate line to the penny, so claims add up to the pence shown', () => {
    // 2.5h at £23.17 is £57.925 — paid as £57.93.
    const c = calcEntry(baseEntry({ date:'2026-09-25', hours133:'2.5' }), { rank:'Constable', service:'PC 4' });
    expect(c.ot).toBe(57.93);
    expect(c.gross).toBe(57.93);
  });

  it('adds a PA enhancement flat rate on top of overtime pay', () => {
    const rates = getRates(SETTINGS.rank, SETTINGS.service, '2026-08-15');
    const e = baseEntry({ hours133:'1', paRate:'PA2' });
    const c = calcEntry(e, SETTINGS);
    expect(c.pa).toBe(98);
    expect(c.gross).toBeCloseTo(rates.r133 + 98, 6);
  });

  it('treats an entry with no rank/service configured as earning zero', () => {
    const c = calcEntry(baseEntry({ hours133:'5' }), { rank:'', service:'' });
    expect(c.gross).toBe(0);
  });

  describe('TOIL banking', () => {
    it('reduces the CASH portion of overtime by the TOIL hours taken, but not the hours-worked total', () => {
      const rates = getRates(SETTINGS.rank, SETTINGS.service, '2026-08-15');
      // Worked 4h at the 1.33x tier, but banked 3h of it as TOIL instead of pay.
      const e = baseEntry({ hours133:'4', otRateTier:'hours133', toilHours:'3', takeAs:'toil' });
      const c = calcEntry(e, SETTINGS);
      expect(c.h1).toBe(4);        // hours WORKED stays the full 4
      expect(c.payH1).toBe(1);     // hours PAID drops to 4-3=1
      expect(c.ot1).toBeCloseTo(1 * rates.r133, 6);
    });

    it('banks time-and-a-third TOIL at exactly 4/3, so 2h worked banks 2h 40m', () => {
      const c = calcEntry(baseEntry({ hours133:'2', otRateTier:'hours133', toilHours:'2', takeAs:'toil' }), SETTINGS);
      expect(c.toilBanked * 60).toBeCloseTo(160, 9);
    });

    it('banks TOIL hours at the multiplier for the tier they were worked at', () => {
      const e150 = baseEntry({ hours150:'2', otRateTier:'hours150', toilHours:'2', takeAs:'toil' });
      const c150 = calcEntry(e150, SETTINGS);
      expect(c150.toilBanked).toBeCloseTo(2 * 1.5, 6); // 3.0 banked hours

      const e200 = baseEntry({ hours200:'2', otRateTier:'hours200', toilHours:'2', takeAs:'toil' });
      const c200 = calcEntry(e200, SETTINGS);
      expect(c200.toilBanked).toBeCloseTo(2 * 2.0, 6); // 4.0 banked hours
    });

    it('never reduces pay below zero even if toilHours exceeds the worked hours for that tier', () => {
      const e = baseEntry({ hours133:'2', otRateTier:'hours133', toilHours:'5' });
      const c = calcEntry(e, SETTINGS);
      expect(c.payH1).toBe(0);
    });

    it('only reduces the tier matching otRateTier — the other tiers are paid in full', () => {
      const e = baseEntry({ hours133:'2', hours150:'2', otRateTier:'hours133', toilHours:'2' });
      const c = calcEntry(e, SETTINGS);
      expect(c.payH1).toBe(0); // 2h - 2h TOIL
      expect(c.payH2).toBe(2); // untouched — TOIL only applies to the 1.33x tier here
    });
  });
});

describe('isOtSubmitted / isPaSubmitted', () => {
  it('treats undefined as submitted (defensive default for legacy entries)', () => {
    expect(isOtSubmitted({})).toBe(true);
    expect(isPaSubmitted({})).toBe(true);
  });

  it('only an explicit false counts as not submitted', () => {
    expect(isOtSubmitted({ otSubmitted:false })).toBe(false);
    expect(isOtSubmitted({ otSubmitted:true })).toBe(true);
    expect(isOtSubmitted({ otSubmitted:null })).toBe(true);
  });
});

describe('effectiveOtDate / effectivePaDate', () => {
  it('uses the submission date when one is recorded', () => {
    expect(effectiveOtDate({ date:'2026-08-01', otSubmittedDate:'2026-08-20' })).toBe('2026-08-20');
  });
  it('falls back to the shift date when no submission date is recorded', () => {
    expect(effectiveOtDate({ date:'2026-08-01', otSubmittedDate:'' })).toBe('2026-08-01');
    expect(effectivePaDate({ date:'2026-08-01' })).toBe('2026-08-01');
  });
});

describe('periodIdxForDate', () => {
  it('finds the period containing a given date', () => {
    const idx = periodIdxForDate(PAY_PERIODS[3].start);
    expect(idx).toBe(3);
  });
  it('returns -1 for a date outside all known periods', () => {
    expect(periodIdxForDate('1900-01-01')).toBe(-1);
  });
});

describe('crossPeriodInfo', () => {
  const ownPeriodIdx = periodIdxForDate('2026-08-15');
  const otherPeriodDate = PAY_PERIODS[(ownPeriodIdx + 1) % PAY_PERIODS.length].start;

  it('returns null when nothing has moved to a different period', () => {
    const e = baseEntry({ hours133:'2', date:'2026-08-15', otSubmittedDate:'2026-08-15' });
    expect(crossPeriodInfo(e, SETTINGS)).toBeNull();
  });

  it('flags overtime submitted into a different period than it was worked in', () => {
    const e = baseEntry({ hours133:'2', date:'2026-08-15', otSubmittedDate: otherPeriodDate });
    const info = crossPeriodInfo(e, SETTINGS);
    expect(info).not.toBeNull();
    expect(info.ot).toBe(true);
    expect(info.pa).toBeUndefined();
  });

  it('flags PA paid on a different payday from the shift overtime', () => {
    // PA in by 31 Aug is paid in September; the shift's overtime is October pay.
    const e = baseEntry({ paRate:'PA1', date:'2026-08-15', paSubmittedDate:'2026-08-15' });
    const info = crossPeriodInfo(e, SETTINGS);
    expect(info).not.toBeNull();
    expect(info.pa).toBe(true);
  });

  it('never flags a move for money that was never submitted', () => {
    const e = baseEntry({ hours133:'2', date:'2026-08-15', otSubmitted:false, otSubmittedDate: otherPeriodDate });
    expect(crossPeriodInfo(e, SETTINGS)).toBeNull();
  });

  it('combines OT and PA into one label when both moved to the SAME other period', () => {
    const e = baseEntry({
      hours133:'2', paRate:'PA1', date:'2026-08-15',
      otSubmittedDate: otherPeriodDate, paSubmittedDate: '2026-10-05',   // both November pay
    });
    const info = crossPeriodInfo(e, SETTINGS);
    expect(info.both).toBe(true);
  });
});

describe('PA payday (paid the month after it goes in)', () => {
  it('pays PA in by the end of a month on the next month\'s payday', () => {
    expect(paPayPeriodFor('2026-12-03').month).toBe('January 2027');
    expect(paPayPeriodFor('2026-12-31').month).toBe('January 2027');
    expect(paPayPeriodFor('2027-01-01').month).toBe('February 2027');
    expect(paPayPeriodFor('2027-01-31').month).toBe('February 2027');
  });
  it('crosses the pay year end', () => {
    expect(paPayPeriodFor('2027-03-15').month).toBe('April 2027');
    expect(paPayPeriodFor('2026-03-20').month).toBe('April 2026');
  });
  it('paPayDate falls inside the overtime period that carries that payday', () => {
    const e = baseEntry({ paRate:'PA1', date:'2026-12-20', paSubmittedDate:'2026-12-22' });
    const d = paPayDate(e), p = PAY_PERIODS.find(x => x.month === 'January 2027');
    expect(d >= p.start && d <= p.end).toBe(true);
  });
  it('gives each payday its PA window: the calendar month before', () => {
    expect(paWindowFor('January 2027')).toEqual({ start:'2026-12-01', end:'2026-12-31' });
    expect(paWindowFor('March 2027')).toEqual({ start:'2027-02-01', end:'2027-02-28' });
  });
});
