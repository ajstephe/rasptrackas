import { describe, it, expect } from 'vitest';
import { themeInSeason, seasonUntil, isSpecialTheme } from './seasonal.js';

const d = iso => new Date(iso + 'T12:00:00');

describe('seasonal themes', () => {
  it('offers Lucha Libre only in January', () => {
    expect(isSpecialTheme('lucha')).toBe(true);
    expect(themeInSeason('lucha', d('2026-12-31'))).toBe(false);
    expect(themeInSeason('lucha', d('2027-01-01'))).toBe(true);
    expect(themeInSeason('lucha', d('2027-01-31'))).toBe(true);
    expect(themeInSeason('lucha', d('2027-02-01'))).toBe(false);
    expect(seasonUntil('lucha')).toBe('until 31 Jan');
  });
  it('keeps Festive to 30 Nov – 31 Dec, and everyday themes all year', () => {
    expect(themeInSeason('festive', d('2026-11-29'))).toBe(false);
    expect(themeInSeason('festive', d('2026-12-25'))).toBe(true);
    expect(themeInSeason('festive', d('2027-01-01'))).toBe(false);
    expect(themeInSeason('arcade', d('2027-01-15'))).toBe(true);
  });
});
