import { describe, it, expect } from 'vitest';
import { migrateSettings, migrateEntries, cleanToilTaken, parseBackupFile } from './migrations.js';
import { mergeRemoteRows } from './sync.js';
import { PAY_RATES } from './payRates.js';

// A real, currently-valid rank/service pair, read from PAY_RATES itself
// rather than hardcoded, so this test doesn't silently stop meaning
// anything if the pay scales are ever restructured.
const [validRank] = Object.keys(PAY_RATES);
const [validService] = Object.keys(PAY_RATES[validRank]);

describe('migrateSettings — the app\'s own defence against a rank that no longer exists', () => {
  it('passes through a genuinely valid rank/service pair unchanged', () => {
    expect(migrateSettings({ rank: validRank, service: validService }))
      .toEqual({ rank: validRank, service: validService });
  });

  it('resets to blank defaults when given null (a device that has never set anything)', () => {
    expect(migrateSettings(null)).toEqual({ rank: '', service: '' });
  });

  it('resets to blank when the rank is not a key in the current PAY_RATES table — the exact scenario a rank rename creates', () => {
    expect(migrateSettings({ rank: 'PC (old naming scheme)', service: validService }))
      .toEqual({ rank: '', service: '' });
  });

  it('resets to blank when the rank is valid but the service/pay-point is not', () => {
    expect(migrateSettings({ rank: validRank, service: 'a pay point that no longer exists' }))
      .toEqual({ rank: '', service: '' });
  });

  it('drops any extra fields beyond rank/service — only those two are ever trusted through', () => {
    expect(migrateSettings({ rank: validRank, service: validService, somethingElse: 'should not survive' }))
      .toEqual({ rank: validRank, service: validService });
  });
});

describe('migrateEntries', () => {
  it('defaults missing CARMS submission fields to already-submitted, dated to the shift itself', () => {
    const [migrated] = migrateEntries([{ id: 'a1', date: '2026-01-15', hours133: 2 }]);
    expect(migrated).toMatchObject({
      otSubmitted: true, paSubmitted: true,
      otSubmittedDate: '2026-01-15', paSubmittedDate: '2026-01-15',
    });
  });

  it('leaves an entry that already has these fields untouched', () => {
    const entry = { id: 'a1', date: '2026-01-15', otSubmitted: false, paSubmitted: true, otSubmittedDate: '2026-01-10', paSubmittedDate: '2026-01-12' };
    const [migrated] = migrateEntries([entry]);
    expect(migrated).toEqual(entry);
  });

  it('handles a missing or null list without throwing', () => {
    expect(migrateEntries(null)).toEqual([]);
    expect(migrateEntries(undefined)).toEqual([]);
  });
});

describe('parseBackupFile — the fix for a wrong-file-picked crash', () => {
  it('accepts a genuine backup and migrates entries/settings the same way local boot would', () => {
    const backup = JSON.stringify({
      entries: [{ id: 'a1', date: '2026-01-15', hours133: 2 }], // pre-CARMS-tracking shape
      settings: { rank: validRank, service: validService },
      toilTaken: [{ id: 't1', date: '2026-01-01', hours: 3 }],
    });
    const result = parseBackupFile(backup);
    expect(result.ok).toBe(true);
    expect(result.entries[0]).toMatchObject({ otSubmitted: true, paSubmitted: true, otSubmittedDate: '2026-01-15' });
    expect(result.settings).toEqual({ rank: validRank, service: validService });
    expect(result.toilTaken).toEqual([{ id: 't1', date: '2026-01-01', hours: 3, note: '' }]);
    expect(result.skipped).toBe(0);
  });

  it('does not run toilTaken through migrateEntries — it has no CARMS-submission fields to default', () => {
    const backup = JSON.stringify({ entries: [], toilTaken: [{ id: 't1', date: '2026-01-01', hours: 3 }] });
    const result = parseBackupFile(backup);
    expect(result.toilTaken[0]).not.toHaveProperty('otSubmitted');
    expect(result.toilTaken[0]).not.toHaveProperty('otSubmittedDate');
  });

  it('keeps your current settings when an older backup has none, and defaults toilTaken', () => {
    const result = parseBackupFile(JSON.stringify({ entries: [] }));
    expect(result).toEqual({ ok: true, entries: [], settings: null, toilTaken: [], skipped: 0 });
  });

  it('skips damaged records instead of letting them crash the app, and says how many', () => {
    const result = parseBackupFile(JSON.stringify({
      entries: [null, {}, { id:'e1' }, { id:'e2', date:'2026-05-01', hours133:'1' }],
      toilTaken: [{ id:'t1', hours:2 }, { id:'t2', date:'2026-05-02', hours:'1.5' }],
    }));
    expect(result.ok).toBe(true);
    expect(result.entries.map(e=>e.id)).toEqual(['e2']);
    expect(result.toilTaken).toEqual([{ id:'t2', date:'2026-05-02', hours:1.5, note:'' }]);
    expect(result.skipped).toBe(4);
  });

  it('keeps a dated pay point history in settings, dropping any broken steps', () => {
    const s = migrateSettings({ rank: validRank, service: validService, payHistory:[ { from:'', rank:validRank, service:validService }, { from:'nope', rank:validRank, service:validService }, { from:'2026-10-01', rank:'X', service:'Y' } ] });
    expect(s.payHistory).toEqual([{ from:'', rank:validRank, service:validService }]);
  });

  it('rejects text that is not valid JSON at all — the wrong file entirely — instead of throwing', () => {
    const result = parseBackupFile('this is not json');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/backup/i);
  });

  it('rejects valid JSON that is missing entries, or has entries in the wrong shape — the crash this fix exists for', () => {
    expect(parseBackupFile(JSON.stringify({ settings: {} })).ok).toBe(false);
    expect(parseBackupFile(JSON.stringify({ entries: 'not an array' })).ok).toBe(false);
    expect(parseBackupFile(JSON.stringify(null)).ok).toBe(false);
    expect(parseBackupFile(JSON.stringify(42)).ok).toBe(false);
  });
});

describe('migrateEntries applied to a pull result — the fix for entries syncing in unmigrated', () => {
  it('an entry with no otSubmitted field at all, arriving fresh from a pull that has never seen it before, gets backfilled to submitted — matching what local boot and backup restore already did', () => {
    // Mirrors exactly what App.jsx's pullAndMergeRows now does: run
    // mergeRemoteRows' result through migrateEntries for the entries table.
    // Before this fix that second step didn't happen, so an entry like
    // this reached state with otSubmitted still undefined — safe for
    // isOtSubmitted's own dashboard-facing check, but not for the edit
    // form, which reads the field directly.
    const remoteMap = new Map([
      ['a1', { id: 'a1', date: '2020-01-15', hours133: 3 }], // no otSubmitted/paSubmitted at all
    ]);
    const merged = mergeRemoteRows([], remoteMap, new Map(), () => true);
    const result = migrateEntries(merged);
    expect(result[0]).toMatchObject({ otSubmitted: true, paSubmitted: true, otSubmittedDate: '2020-01-15', paSubmittedDate: '2020-01-15' });
  });

  it('does not touch an entry that already has explicit submission fields, migrated or not', () => {
    const remoteMap = new Map([
      ['a1', { id: 'a1', date: '2026-01-15', hours133: 3, otSubmitted: false, paSubmitted: true, otSubmittedDate: '2026-01-10', paSubmittedDate: '2026-01-12' }],
    ]);
    const merged = mergeRemoteRows([], remoteMap, new Map(), () => true);
    const result = migrateEntries(merged);
    expect(result[0]).toEqual(remoteMap.get('a1'));
  });
});

describe('paidImport setting', () => {
  it('keeps a valid figure and drops a broken one', async () => {
    const { migrateSettings } = await import('./migrations.js');
    const ok = migrateSettings({ rank:'Constable', service:'PC 4', paidImport:{ taxYear:2026, amount:900, basis:'net', gross:1210.5, upTo:'2026-10-20' } });
    expect(ok.paidImport).toEqual({ taxYear:2026, amount:900, basis:'net', gross:1210.5, upTo:'2026-10-20' });
    expect(migrateSettings({ rank:'Constable', service:'PC 4', paidImport:{ taxYear:2026, amount:-5, basis:'gross', gross:-5, upTo:'2026-10-20' } }).paidImport).toBeUndefined();
    expect(migrateSettings({ rank:'Constable', service:'PC 4', paidImport:null }).paidImport).toBeUndefined();
  });
});

describe('synced theme', () => {
  it('keeps a theme id, even before rank and pay point are set, and drops junk', async () => {
    const { migrateSettings } = await import('./migrations.js');
    expect(migrateSettings({ rank:'Constable', service:'PC 4', theme:'arcade' }).theme).toBe('arcade');
    expect(migrateSettings({ rank:'', service:'', theme:'miami' })).toEqual({ rank:'', service:'', theme:'miami' });
    expect(migrateSettings({ rank:'Constable', service:'PC 4', theme:'<script>' }).theme).toBeUndefined();
  });
});

describe('migrateSettings themeAt', () => {
  it('keeps a valid stamp alongside the theme', () => {
    expect(migrateSettings({ rank:'', service:'', theme:'ocean', themeAt:123 })).toEqual({ rank:'', service:'', theme:'ocean', themeAt:123 });
  });
  it('drops a stamp with no theme or a junk stamp', () => {
    expect(migrateSettings({ rank:'', service:'', themeAt:123 })).toEqual({ rank:'', service:'' });
    expect(migrateSettings({ rank:'', service:'', theme:'ocean', themeAt:'x' })).toEqual({ rank:'', service:'', theme:'ocean' });
  });
});

describe('malformed records are dropped or cleaned, not trusted', () => {
  it('drops object/array values that would crash a screen, keeps the rest', () => {
    const [e] = migrateEntries([{ id:'z1', date:'2026-05-01', reason:{ evil:true }, comments:'ok', hours150:'4' }]);
    expect(e.reason).toBeUndefined();
    expect(e.comments).toBe('ok');
    expect(e.hours150).toBe('4');
  });
  it('rejects ids that are not short text or numbers', () => {
    expect(migrateEntries([{ id:{}, date:'2026-05-01' }, { id:'x'.repeat(80), date:'2026-05-01' }])).toEqual([]);
  });
  it('keeps one record per id, the last one', () => {
    const out = migrateEntries([{ id:'d', date:'2026-05-01', reason:'old' }, { id:'d', date:'2026-05-01', reason:'new' }]);
    expect(out).toHaveLength(1);
    expect(out[0].reason).toBe('new');
  });
  it('cleans TOIL the same way', () => {
    expect(cleanToilTaken([{ id:'t', date:'2026-05-01', hours:'2', note:{} }])[0].note).toBe('');
  });
});

import { migrateSettings as mig } from './migrations.js';
describe('tax code in settings', () => {
  const base = { rank:'Constable', service:'PC 4' };
  it('keeps a real code and its changes', () => {
    const out = mig({ ...base, taxCode:{ code:'1271l', basis:'cumulative', changes:[{ id:'a', from:'October 2026', code:'1257L', basis:'month1' }] } });
    expect(out.taxCode).toEqual({ code:'1271L', basis:'cumulative', changes:[{ id:'a', from:'October 2026', code:'1257L', basis:'month1' }] });
  });
  it('drops bad entries and leaves the default out', () => {
    expect(mig({ ...base, taxCode:{ code:'1257L', basis:'cumulative', changes:[] } }).taxCode).toBeUndefined();
    const out = mig({ ...base, taxCode:{ code:'nonsense', basis:'x', changes:[{ id:'a', from:'bad', code:'1257L' }, { id:'b', from:'May 2026', code:'S1257L' }, 5] } });
    expect(out.taxCode).toBeUndefined();
  });
});
describe('figures to date from a payslip in settings', () => {
  const base = { rank:'Constable', service:'PC 4' };
  it('keeps real figures', () => {
    expect(mig({ ...base, payslipYtd:{ month:'November 2026', taxable:30123.456, tax:5000.1 } }).payslipYtd)
      .toEqual({ month:'November 2026', taxable:30123.46, tax:5000.1 });
  });
  it('drops anything else', () => {
    [{ month:'bad', taxable:1, tax:1 }, { month:'November 2026', taxable:'1', tax:1 }, { month:'November 2026', taxable:-1, tax:1 }, 'x']
      .forEach(payslipYtd => expect(mig({ ...base, payslipYtd }).payslipYtd).toBeUndefined());
  });
});
describe('moved forces in settings', () => {
  const base = { rank:'Constable', service:'PC 4' };
  it('keeps a real P45', () => {
    expect(mig({ ...base, forceMove:{ on:true, leaving:'2026-09-20', pay:27500.123, tax:4800 } }).forceMove).toEqual({ on:true, leaving:'2026-09-20', pay:27500.12, tax:4800 });
  });
  it('drops it when off or not real', () => {
    [{ on:false, leaving:'2026-09-20', pay:1, tax:0 }, { on:true, leaving:'20/09/2026', pay:1, tax:0 }, { on:true, leaving:'2026-09-20', pay:'1', tax:0 }, { on:true, leaving:'2026-09-20', pay:1, tax:5 }]
      .forEach(forceMove => expect(mig({ ...base, forceMove }).forceMove).toBeUndefined());
  });
});

describe('taxCodeChecked', () => {
  it('keeps the answered tax code reminder, and only a real true', () => {
    expect(migrateSettings({ taxCodeChecked: true }).taxCodeChecked).toBe(true);
    expect('taxCodeChecked' in migrateSettings({ taxCodeChecked: 'yes' })).toBe(false);
  });
});

describe('police pension opt-out setting', () => {
  it('keeps valid opt-out months and drops anything else', () => {
    const out = migrateSettings({ rank:'Constable', service:'PC 4', pensionOptOut:[{ from:'December 2026', out:true }, { from:'nonsense' }, { from:'March 2027', out:false }, 'x'] });
    expect(out.pensionOptOut).toEqual([{ from:'December 2026', out:true }, { from:'March 2027', out:false }]);
    expect(migrateSettings({ rank:'Constable', service:'PC 4' }).pensionOptOut).toBeUndefined();
  });
});

describe('pension opt-out changes', () => {
  it('keeps the latest change for each month and the most recent 12', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ from: 'December 2026', out: i % 2 === 0 }));
    expect(migrateSettings({ rank:'Constable', service:'PC 4', pensionOptOut: many }).pensionOptOut).toEqual([{ from:'December 2026', out:false }]);
    const months = ['April','May','June','July','August','September','October','November','December','January','February','March','April','May'].map((m,i)=>({ from:`${m} ${i<9?2026:i<12?2027:2027}`, out: i%2===0 }));
    const kept = migrateSettings({ rank:'Constable', service:'PC 4', pensionOptOut: months }).pensionOptOut;
    expect(kept).toHaveLength(12);
    expect(kept[kept.length-1]).toEqual(months[months.length-1]);
  });
});
