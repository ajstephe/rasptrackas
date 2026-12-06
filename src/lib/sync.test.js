import { describe, it, expect } from 'vitest';
import { clockOffsetFrom, newestTheme, mergeRemoteRows, hasNoPendingLocalEdit, computeRowPushDiff, chainSequential, remoteSettingsChanged, isStaleSettingsUpdate, applyRemoteDelta, findRemovedIds, findMissingIds, needsIdList, pullSince, advanceCursor, needsFullPull, PULL_OVERLAP_MS, pushModeFor, wipeAction, trackPending } from './sync.js';

const wait = (ms) => new Promise(r => setTimeout(r, ms));

// isWithinCloudRetention stubs — the real one only matters for the
// "synced before, now gone remotely" branch, so tests that don't touch
// that branch use a stub that would fail loudly if it were ever consulted.
const neverCalled = () => { throw new Error('isWithinCloudRetention should not have been called'); };
const alwaysWithin = () => true;
const neverWithin = () => false;

describe('hasNoPendingLocalEdit — the shared guard behind every remote-overwrites-local decision', () => {
  it('is safe to overwrite when there is no local item at all', () => {
    expect(hasNoPendingLocalEdit(undefined, JSON.stringify({ id: 'a1', hours: 5 }))).toBe(true);
    expect(hasNoPendingLocalEdit(null, JSON.stringify({ id: 'a1', hours: 5 }))).toBe(true);
  });

  it('is safe to overwrite when this id has never been synced before, even if the local item differs from the incoming one — the round-12 cold-start case', () => {
    const local = { id: 'a1', hours: 1, note: 'stale' };
    expect(hasNoPendingLocalEdit(local, undefined)).toBe(true);
  });

  it('is safe to overwrite when the local item still matches what was last synced', () => {
    const local = { id: 'a1', hours: 9.5 };
    expect(hasNoPendingLocalEdit(local, JSON.stringify(local))).toBe(true);
  });

  it('is NOT safe to overwrite when the local item has diverged from what was last synced — a genuine pending edit', () => {
    const local = { id: 'a1', hours: 5, note: 'edited locally, not pushed yet' };
    const priorSynced = JSON.stringify({ id: 'a1', hours: 9.5, note: 'older remote value' });
    expect(hasNoPendingLocalEdit(local, priorSynced)).toBe(false);
  });
});

describe('chainSequential — the fix for the delete-then-fast-Undo race', () => {
  it('runs a second call for the same key only after the first has fully settled, even though the first is still slower', async () => {
    const chainMap = {};
    const order = [];
    const first = chainSequential(chainMap, 'entries', async () => {
      await wait(30); // simulates a slow network call still in flight
      order.push('first-done');
    });
    const second = chainSequential(chainMap, 'entries', async () => {
      // If this ran concurrently with `first` instead of waiting for it,
      // it would push 'second-done' before 'first-done' — exactly the
      // delete-then-Undo race, where Undo's push read stale bookkeeping
      // because the delete's own push hadn't finished mutating it yet.
      order.push('second-done');
    });
    await Promise.all([first, second]);
    expect(order).toEqual(['first-done', 'second-done']);
  });

  it('still runs the next call for the same key even if the previous one rejected', async () => {
    const chainMap = {};
    const order = [];
    const failing = chainSequential(chainMap, 'entries', async () => {
      order.push('failing-ran');
      throw new Error('simulated push failure');
    });
    const next = chainSequential(chainMap, 'entries', async () => {
      order.push('next-ran');
    });
    await Promise.allSettled([failing, next]);
    expect(order).toEqual(['failing-ran', 'next-ran']);
  });

  it('does not serialize calls made under different keys against each other', async () => {
    const chainMap = {};
    const order = [];
    const entriesCall = chainSequential(chainMap, 'entries', async () => {
      await wait(30);
      order.push('entries-done');
    });
    const toilCall = chainSequential(chainMap, 'toil_taken', async () => {
      order.push('toil-done'); // unrelated table — should not wait on entries
    });
    await Promise.all([entriesCall, toilCall]);
    expect(order).toEqual(['toil-done', 'entries-done']);
  });
});

describe('computeRowPushDiff', () => {
  it('upserts an item whose JSON has diverged from what was last synced', () => {
    const items = [{ id: 'a1', hours: 5 }];
    const lastSynced = new Map([['a1', JSON.stringify({ id: 'a1', hours: 9 })]]);
    expect(computeRowPushDiff(items, lastSynced)).toEqual({ toUpsert: [items[0]], toDelete: [] });
  });

  it('does not upsert an item that already matches what was last synced', () => {
    const item = { id: 'a1', hours: 9 };
    const lastSynced = new Map([['a1', JSON.stringify(item)]]);
    expect(computeRowPushDiff([item], lastSynced)).toEqual({ toUpsert: [], toDelete: [] });
  });

  it('deletes an id that lastSyncedMap still has but is no longer in the local items', () => {
    const lastSynced = new Map([['gone1', JSON.stringify({ id: 'gone1', hours: 3 })]]);
    expect(computeRowPushDiff([], lastSynced)).toEqual({ toUpsert: [], toDelete: ['gone1'] });
  });

  it('the round-12/round-13 hazard: an empty lastSyncedMap (no sync history yet) treats every local item as needing upsert, even ones that are actually stale duplicates a pull is about to correct — this is exactly why callers must not invoke pushRowChanges until the initial post-unlock pull has finished (initialSyncDoneRef in App.jsx), not something this diff can fix on its own', () => {
    const items = [
      { id: 'staleA', hours: 1 },
      { id: 'staleB', hours: 2 },
      { id: 'genuinelyNew', hours: 3 },
    ];
    const lastSynced = new Map(); // fresh device, nothing synced yet

    const { toUpsert } = computeRowPushDiff(items, lastSynced);

    expect(toUpsert).toEqual(items); // all three — the diff itself cannot distinguish them
  });
});

describe('mergeRemoteRows — cold-start (device has never synced before)', () => {
  it('takes the remote copy when a fresh device has a different local value for the same id — the round-12 bug', () => {
    // This is exactly the scenario that shipped broken: a device whose
    // lastSyncedMap is empty (real account, first sign-in on this browser)
    // has a locally-stale row sharing an id with a different, correct
    // remote row. Before the fix, undefined !== JSON.stringify(local) read
    // as "pending edit" and kept the stale local row, then would have
    // pushed it back over the server on the next push cycle.
    const local = [{ id: 'a1', hours: 4, note: 'stale local guess' }];
    const remoteMap = new Map([['a1', { id: 'a1', hours: 9.5, note: 'correct remote value' }]]);
    const lastSynced = new Map(); // empty — never synced before

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([{ id: 'a1', hours: 9.5, note: 'correct remote value' }]);
    // Must also record it as synced now, so the very next push cycle
    // doesn't re-push the (now-discarded) local version.
    expect(lastSynced.get('a1')).toBe(JSON.stringify({ id: 'a1', hours: 9.5, note: 'correct remote value' }));
  });

  it('still takes the remote copy on cold start when local and remote happen to already match', () => {
    const item = { id: 'a1', hours: 9.5 };
    const local = [item];
    const remoteMap = new Map([['a1', { id: 'a1', hours: 9.5 }]]);
    const lastSynced = new Map();

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([{ id: 'a1', hours: 9.5 }]);
    expect(lastSynced.has('a1')).toBe(true);
  });

  it('keeps a genuinely new local row on cold start when the id does not exist remotely at all', () => {
    const local = [{ id: 'new1', hours: 3 }];
    const remoteMap = new Map(); // nothing on the server yet
    const lastSynced = new Map();

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([{ id: 'new1', hours: 3 }]);
    // Not marked synced — it hasn't been pushed yet, only kept so the next
    // push cycle picks it up.
    expect(lastSynced.has('new1')).toBe(false);
  });
});

describe('mergeRemoteRows — a device with real sync history', () => {
  it('takes the remote copy when the local row matches what was last synced (no pending edit)', () => {
    const remoteItem = { id: 'a1', hours: 9.5 };
    const local = [{ id: 'a1', hours: 9.5 }];
    const remoteMap = new Map([['a1', remoteItem]]);
    const lastSynced = new Map([['a1', JSON.stringify({ id: 'a1', hours: 9.5 })]]);

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([remoteItem]);
  });

  it('keeps the local row when it has a genuine pending edit since the last sync', () => {
    const local = [{ id: 'a1', hours: 5, note: 'edited locally, not pushed yet' }];
    const remoteMap = new Map([['a1', { id: 'a1', hours: 9.5, note: 'older remote value' }]]);
    // lastSynced reflects what this device last knew the row to be BEFORE
    // the local edit — proof there was a real prior sync, and the local
    // copy has since diverged from it.
    const lastSynced = new Map([['a1', JSON.stringify({ id: 'a1', hours: 9.5, note: 'older remote value' })]]);

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([{ id: 'a1', hours: 5, note: 'edited locally, not pushed yet' }]);
    // A real pending edit must not be marked synced against the remote
    // value it's trying to overwrite.
    expect(lastSynced.get('a1')).toBe(JSON.stringify({ id: 'a1', hours: 9.5, note: 'older remote value' }));
  });

  it('drops a row that was synced before, is now gone remotely, and is within the retention window — genuine deletion elsewhere', () => {
    const local = [{ id: 'a1', date: '2026-08-01', hours: 5 }];
    const remoteMap = new Map(); // deleted on another device
    const lastSynced = new Map([['a1', JSON.stringify({ id: 'a1', date: '2026-08-01', hours: 5 })]]);

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, alwaysWithin);

    expect(merged).toEqual([]);
  });

  it('keeps a row that was synced before, is now gone remotely, but is outside the retention window — expected pruning, not a deletion', () => {
    const local = [{ id: 'old1', date: '2020-01-01', hours: 5 }];
    const remoteMap = new Map(); // pruned server-side for storage
    const lastSynced = new Map([['old1', JSON.stringify({ id: 'old1', date: '2020-01-01', hours: 5 })]]);

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverWithin);

    expect(merged).toEqual([{ id: 'old1', date: '2020-01-01', hours: 5 }]);
  });

  it('does not resurrect a row this device already deleted locally and is still waiting to push', () => {
    // Row is gone from local state (already deleted here) but the
    // soft-delete push hasn't landed yet, so it's still on the server and
    // still shows up in remoteMap. lastSynced still has the id from before
    // the deletion — that's the signal this device already knows about it
    // and shouldn't treat it as new.
    const local = []; // deleted locally
    const remoteMap = new Map([['a1', { id: 'a1', hours: 9.5, deleted_at: null }]]);
    const lastSynced = new Map([['a1', JSON.stringify({ id: 'a1', hours: 9.5 })]]);

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([]);
  });

  it('pulls in a genuinely new row from another device', () => {
    const local = [];
    const remoteItem = { id: 'fromOtherDevice', hours: 6 };
    const remoteMap = new Map([['fromOtherDevice', remoteItem]]);
    const lastSynced = new Map(); // never seen this id before, on an otherwise-experienced device

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, neverCalled);

    expect(merged).toEqual([remoteItem]);
    expect(lastSynced.get('fromOtherDevice')).toBe(JSON.stringify(remoteItem));
  });
});

describe('mergeRemoteRows — mixed, multi-row scenarios', () => {
  it('resolves every branch correctly in a single pass across several rows at once', () => {
    const local = [
      { id: 'coldStartConflict', hours: 1 },       // cold start, differs from remote → remote wins
      { id: 'pendingEdit', hours: 2 },              // real pending edit → local wins
      { id: 'deletedElsewhere', date: '2026-08-01', hours: 3 }, // gone remotely, within retention → dropped
      { id: 'prunedOld', date: '2020-01-01', hours: 4 },        // gone remotely, outside retention → kept
    ];
    const remoteMap = new Map([
      ['coldStartConflict', { id: 'coldStartConflict', hours: 99 }],
      ['pendingEdit', { id: 'pendingEdit', hours: 88 }],
      ['newFromOtherDevice', { id: 'newFromOtherDevice', hours: 77 }],
    ]);
    const lastSynced = new Map([
      // coldStartConflict absent — never synced
      ['pendingEdit', JSON.stringify({ id: 'pendingEdit', hours: 88 })],
      ['deletedElsewhere', JSON.stringify({ id: 'deletedElsewhere', date: '2026-08-01', hours: 3 })],
      ['prunedOld', JSON.stringify({ id: 'prunedOld', date: '2020-01-01', hours: 4 })],
      // newFromOtherDevice absent — genuinely new
    ]);
    const isWithinCloudRetention = (date) => date === '2026-08-01'; // only the recent one is "within"

    const merged = mergeRemoteRows(local, remoteMap, lastSynced, isWithinCloudRetention);

    expect(merged).toEqual(expect.arrayContaining([
      { id: 'coldStartConflict', hours: 99 },
      { id: 'pendingEdit', hours: 2 },
      { id: 'prunedOld', date: '2020-01-01', hours: 4 },
      { id: 'newFromOtherDevice', hours: 77 },
    ]));
    expect(merged).toHaveLength(4); // deletedElsewhere correctly dropped
  });
});

describe('remoteSettingsChanged — the guard behind not re-applying a settings echo of this device\'s own edit', () => {
  it('is false when the migrated remote value is identical to current settings, even as a different object', () => {
    const current = { rank: 'Constable', service: 'PC 3' };
    const migratedEcho = { rank: 'Constable', service: 'PC 3' }; // a new object, same content
    expect(remoteSettingsChanged(migratedEcho, current)).toBe(false);
  });

  it('is true when the remote value genuinely differs — a real change from elsewhere still applies', () => {
    const current = { rank: 'Constable', service: 'PC 3' };
    const fromAnotherDevice = { rank: 'Sergeant', service: 'PS 1' };
    expect(remoteSettingsChanged(fromAnotherDevice, current)).toBe(true);
  });

  it('is true the very first time, before any local settings exist', () => {
    expect(remoteSettingsChanged({ rank: 'Constable', service: 'PC 3' }, { rank: '', service: '' })).toBe(true);
  });

  it('ignores key order — a field added on this device lands last, the migrated copy puts it in its own place', () => {
    // e.g. the synced theme: setTheme appends `theme`, migrateSettings puts
    // it after payHistory/paidImport. Same content must read as unchanged,
    // or every self-echo would re-fire the "Saved" badge.
    const a = { rank: 'Constable', service: 'PC 3', paidImport: { taxYear: 2026, gross: 5 }, theme: 'miami' };
    const b = { theme: 'miami', rank: 'Constable', service: 'PC 3', paidImport: { gross: 5, taxYear: 2026 } };
    expect(remoteSettingsChanged(a, b)).toBe(false);
    expect(remoteSettingsChanged(a, { ...b, theme: 'tube' })).toBe(true);
  });
});

describe('isStaleSettingsUpdate — catching a delayed echo that arrives after a newer write already landed', () => {
  it('is never stale when nothing has been established yet', () => {
    expect(isStaleSettingsUpdate('2026-01-01T00:00:00.000Z', null)).toBe(false);
    expect(isStaleSettingsUpdate('2026-01-01T00:00:00.000Z', undefined)).toBe(false);
  });

  it('is stale when the incoming update is older than what is already known', () => {
    expect(isStaleSettingsUpdate('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:05.000Z')).toBe(true);
  });

  it('is stale when the incoming update has the exact same timestamp — not newer, so not worth reapplying', () => {
    expect(isStaleSettingsUpdate('2026-01-01T00:00:05.000Z', '2026-01-01T00:00:05.000Z')).toBe(true);
  });

  it('is not stale when the incoming update is genuinely newer — the real Wipe-then-edit scenario this exists for', () => {
    // Wipe's own blank push landed at :00; the person's very next edit
    // (Rank + Pay Point) pushed successfully afterward at :02. Even if
    // Wipe's blank write's realtime echo is still in flight and arrives
    // after both, its own updated_at (:00) is what gets compared — not
    // when the echo happens to arrive — so it correctly reads as stale
    // against the :02 the real edit already established.
    const wipeWriteTime = '2026-01-01T00:00:00.000Z';
    const realEditTime = '2026-01-01T00:00:02.000Z';
    expect(isStaleSettingsUpdate(wipeWriteTime, realEditTime)).toBe(true);
    expect(isStaleSettingsUpdate(realEditTime, wipeWriteTime)).toBe(false);
  });
});

describe('applyRemoteDelta — incremental pulls', () => {
  const j = (x) => JSON.stringify(x);
  const synced = (...items) => new Map(items.map(it => [it.id, j(it)]));

  it('leaves local items the delta does not mention alone, even ones synced before (unchanged, not deleted)', () => {
    const a = { id: 'a', hours: 1 }, b = { id: 'b', hours: 2 };
    const last = synced(a, b);
    expect(applyRemoteDelta([a, b], [], last)).toEqual([a, b]);
    expect(last.size).toBe(2);
  });

  it('takes a changed row from another device when there is no pending local edit', () => {
    const a = { id: 'a', hours: 1 }, a2 = { id: 'a', hours: 9 };
    const last = synced(a);
    expect(applyRemoteDelta([a], [{ id: 'a', deleted: false, item: a2 }], last)).toEqual([a2]);
    expect(last.get('a')).toBe(j(a2));
  });

  it('keeps a pending local edit over the incoming row', () => {
    const a = { id: 'a', hours: 1 }, mine = { id: 'a', hours: 5 }, theirs = { id: 'a', hours: 9 };
    const last = synced(a);
    expect(applyRemoteDelta([mine], [{ id: 'a', deleted: false, item: theirs }], last)).toEqual([mine]);
    expect(last.get('a')).toBe(j(a));
  });

  it('adds a row that is new from another device', () => {
    const a = { id: 'a', hours: 1 }, n = { id: 'n', hours: 3 };
    const last = synced(a);
    expect(applyRemoteDelta([a], [{ id: 'n', deleted: false, item: n }], last)).toEqual([a, n]);
    expect(last.get('n')).toBe(j(n));
  });

  it('does not resurrect a row this device deleted whose soft-delete has not landed yet', () => {
    const gone = { id: 'g', hours: 1 };
    const last = synced(gone);
    expect(applyRemoteDelta([], [{ id: 'g', deleted: false, item: gone }], last)).toEqual([]);
  });

  it('drops a synced item that another device deleted', () => {
    const a = { id: 'a', hours: 1 }, b = { id: 'b', hours: 2 };
    const last = synced(a, b);
    expect(applyRemoteDelta([a, b], [{ id: 'a', deleted: true }], last)).toEqual([b]);
    expect(last.has('a')).toBe(false);
  });

  it('keeps an item marked deleted on the server that this device has not synced (an Undo still pushing)', () => {
    const a = { id: 'a', hours: 1 };
    const last = new Map();
    expect(applyRemoteDelta([a], [{ id: 'a', deleted: true }], last)).toEqual([a]);
  });

  it('is a no-op when the overlap window re-reads rows already applied', () => {
    const a = { id: 'a', hours: 1 };
    const last = synced(a);
    const once = applyRemoteDelta([a], [{ id: 'a', deleted: false, item: { ...a } }], last);
    expect(once).toEqual([a]);
    expect(applyRemoteDelta(once, [{ id: 'a', deleted: false, item: { ...a } }], last)).toEqual([a]);
  });
});

describe('pull cursor helpers', () => {
  it('asks for a few minutes before the cursor', () => {
    const c = '2026-10-22T10:00:00.000Z';
    expect(Date.parse(c) - Date.parse(pullSince(c))).toBe(PULL_OVERLAP_MS);
  });

  it('moves the cursor to the newest row seen, never backwards', () => {
    const c = '2026-10-22T10:00:00.000Z';
    expect(advanceCursor(c, [{ updated_at: '2026-10-22T09:00:00+00:00' }])).toBe(c);
    expect(advanceCursor(c, [{ updated_at: '2026-10-22T11:30:00.123456+00:00' }, { updated_at: '2026-10-22T11:00:00+00:00' }])).toBe('2026-10-22T11:30:00.123Z');
    expect(advanceCursor(null, [])).toBe(null);
  });

  it('wants a full pull with no cursor, and once a week after that', () => {
    expect(needsFullPull(null, '2026-10-22')).toBe(true);
    expect(needsFullPull({ cursor: null, fullAt: '2026-10-22' }, '2026-10-22')).toBe(true);
    expect(needsFullPull({ cursor: 'x', fullAt: '2026-10-20' }, '2026-10-22')).toBe(false);
    expect(needsFullPull({ cursor: 'x', fullAt: '2026-10-15' }, '2026-10-22')).toBe(true);
  });
});

describe('findRemovedIds — rows hard-deleted from the server', () => {
  const j = (x) => JSON.stringify(x);
  it('flags synced, in-window items missing from the live ids', () => {
    const a = { id: 'a', date: '2026-09-01' }, b = { id: 'b', date: '2026-09-02' };
    const last = new Map([['a', j(a)], ['b', j(b)]]);
    expect(findRemovedIds([a, b], new Set(['b']), last, alwaysWithin)).toEqual(['a']);
  });
  it('leaves never-synced items and items past the retention window', () => {
    const fresh = { id: 'f', date: '2026-09-01' }, old = { id: 'o', date: '2020-01-01' };
    const last = new Map([['o', j(old)]]);
    expect(findRemovedIds([fresh, old], new Set(), last, neverWithin)).toEqual([]);
  });
});

describe('needsIdList — skipping the live-id download when nothing was removed', () => {
  const j = (x) => JSON.stringify(x);
  const a = { id: 'a', date: '2026-09-01' }, b = { id: 'b', date: '2026-09-02' }, old = { id: 'o', date: '2020-01-01' };
  const within = (d) => d >= '2025-01-01';
  it('skips when the server count matches what this device has synced', () => {
    expect(needsIdList(2, [a, b], new Map([['a', j(a)], ['b', j(b)]]), within)).toBe(false);
  });
  it('fetches when the server has fewer rows (something removed outright)', () => {
    expect(needsIdList(1, [a, b], new Map([['a', j(a)], ['b', j(b)]]), within)).toBe(true);
  });
  it('skips when the only gap is rows already pruned for age', () => {
    expect(needsIdList(2, [a, b, old], new Map([['a', j(a)], ['b', j(b)], ['o', j(old)]]), within)).toBe(false);
  });
  it('skips when an old row is still on the server waiting for the prune', () => {
    expect(needsIdList(3, [a, b, old], new Map([['a', j(a)], ['b', j(b)], ['o', j(old)]]), within)).toBe(false);
  });
  it('counts a synced id this device is still deleting as live (its soft-delete has not landed)', () => {
    expect(needsIdList(2, [a], new Map([['a', j(a)], ['b', j(b)]]), within)).toBe(false);
  });
});

describe('findMissingIds — server rows this device never pulled', () => {
  it('flags live rows that are neither held locally nor known-synced', () => {
    const last = new Map([['c', '{}']]);
    expect(findMissingIds([{ id: 'c' }], new Set(['a', 'b', 'c']), last)).toEqual(['a', 'b']);
  });
  it('ignores rows this device synced and then deleted (delete still pending)', () => {
    const last = new Map([['a', '{}']]);
    expect(findMissingIds([], new Set(['a']), last)).toEqual([]);
  });
  it('is empty when the device already has everything', () => {
    expect(findMissingIds([{ id: 'a' }, { id: 'b' }], new Set(['a', 'b']), new Map([['a', '{}'], ['b', '{}']]))).toEqual([]);
  });
});

describe('hasNoPendingLocalEdit — same content, different key order', () => {
  it('is not a pending edit when only the key order differs', async () => {
    const { hasNoPendingLocalEdit } = await import('./sync.js');
    const synced = JSON.stringify({ theme:'miami', rank:'Constable', service:'PC 4' });
    expect(hasNoPendingLocalEdit({ rank:'Constable', service:'PC 4', theme:'miami' }, synced)).toBe(true);
    expect(hasNoPendingLocalEdit({ rank:'Constable', service:'PC 4', theme:'tube' }, synced)).toBe(false);
  });
});

describe('dropUnheldSynced — a device that lost items locally must not delete them everywhere', () => {
  it('forgets synced ids the device does not hold, so no delete is pushed for them', async () => {
    const { dropUnheldSynced, computeRowPushDiff } = await import('./sync.js');
    const synced = new Map([['a','{}'],['b','{}'],['c','{}']]);
    const local = [{ id:'a' }];
    dropUnheldSynced(synced, local);
    expect([...synced.keys()]).toEqual(['a']);
    expect(computeRowPushDiff(local, synced).toDelete).toEqual([]);
  });
});

describe('newestTheme', () => {
  const base = { rank:'PC', service:'4', theme:'ocean', themeAt:100 };
  it('takes a newer pick from the other copy', () => {
    expect(newestTheme(base, { theme:'arcade', themeAt:200 })).toEqual({ ...base, theme:'arcade', themeAt:200 });
  });
  it('keeps its own theme when the other pick is older', () => {
    expect(newestTheme(base, { theme:'arcade', themeAt:50 })).toBe(base);
  });
  it('an unstamped theme (older app) never beats a stamped one', () => {
    expect(newestTheme(base, { theme:'arcade' })).toBe(base);
  });
  it('fills in a theme the base has lost', () => {
    expect(newestTheme({ rank:'PC', service:'4' }, { theme:'arcade', themeAt:5 })).toEqual({ rank:'PC', service:'4', theme:'arcade', themeAt:5 });
  });
  it('returns the same object when nothing changes', () => {
    expect(newestTheme(base, { ...base })).toBe(base);
    expect(newestTheme(base, null)).toBe(base);
  });
});

describe('mergeSettings3 (field-by-field settings merge)', async () => {
  const { mergeSettings3 } = await import('./sync.js');
  const base = { rank:'Constable', service:'PC 4', deductions:[] };
  it('keeps both sides\' changes to different fields', () => {
    const local = { ...base, deductions:[{ id:'a', name:'Fed', amount:'23.94', when:'after' }] };
    const remote = { ...base, service:'PC 5', payHistory:[{ from:'2026-11-01', rank:'Constable', service:'PC 5' }] };
    const m = mergeSettings3(base, local, remote);
    expect(m.service).toBe('PC 5');
    expect(m.payHistory).toHaveLength(1);
    expect(m.deductions[0].name).toBe('Fed');
  });
  it('a field this device changed wins over the other device', () => {
    const m = mergeSettings3(base, { ...base, service:'PC 6' }, { ...base, service:'PC 5' });
    expect(m.service).toBe('PC 6');
  });
  it('takes a field the other device removed when this device left it alone', () => {
    const b = { ...base, paidImport:{ taxYear:2026 } };
    const m = mergeSettings3(b, { ...b }, { ...base });
    expect(m.paidImport).toBeUndefined();
  });
  it('the newest theme pick wins', () => {
    const m = mergeSettings3(base, { ...base, theme:'tube', themeAt:1 }, { ...base, theme:'miami', themeAt:2 });
    expect(m.theme).toBe('miami');
  });
});

describe('clockOffsetFrom and theme picks across skewed clocks', () => {
  it('measures the offset against the round-trip midpoint', () => {
    const sent = Date.parse('2026-11-14T10:00:00.000Z');
    expect(clockOffsetFrom('2026-11-14T10:05:00.100Z', sent, sent + 200)).toBe(5 * 60000);
    expect(clockOffsetFrom('2026-11-14T09:59:00.100Z', sent, sent + 200)).toBe(-60000);
  });
  it('ignores slow or broken readings', () => {
    expect(clockOffsetFrom('2026-11-14T10:00:00Z', 0, 20000)).toBeNull();
    expect(clockOffsetFrom('not a date', 0, 100)).toBeNull();
    expect(clockOffsetFrom('2026-11-14T10:00:00Z', 100, 50)).toBeNull();
  });
  it('the later pick wins once both devices stamp in server time', () => {
    const server = Date.parse('2026-11-14T10:00:00Z');
    const pcOffset = -60 * 60000, phoneOffset = 0;          // the PC's clock is an hour fast
    const pcClock = server + 60 * 60000, phoneClock = server + 30000;
    const pc = { rank: 'Constable', service: 'PC 4', theme: 'miami', themeAt: pcClock + pcOffset };
    const phone = { ...pc, theme: 'barista', themeAt: phoneClock + phoneOffset }; // picked 30s later
    expect(newestTheme(pc, phone).theme).toBe('barista');
    expect(newestTheme(phone, pc).theme).toBe('barista');
    // Without the offset, the PC's fast clock would have won.
    expect(newestTheme({ ...pc, themeAt: pcClock }, phone).theme).toBe('miami');
  });
});

describe('pushModeFor', () => {
  const within = d => d >= '2024-04-01';
  const synced = new Map([['a', '{}'], ['old', '{}'], ['t', '{}']]);
  it('inserts items this device has never synced', () => {
    expect(pushModeFor({ id: 'new', date: '2026-11-01' }, synced, within)).toBe('upsert');
  });
  it('updates items synced before, so a wiped row is not recreated', () => {
    expect(pushModeFor({ id: 'a', date: '2026-11-01' }, synced, within)).toBe('update');
    expect(pushModeFor({ id: 't' }, synced, within)).toBe('update');
  });
  it('keeps the upsert for rows pruned from the cloud for age', () => {
    expect(pushModeFor({ id: 'old', date: '2023-05-01' }, synced, within)).toBe('upsert');
  });
  it('keeps the upsert when a pruned row has its date moved into the window', () => {
    const m = new Map([['p', JSON.stringify({ id: 'p', date: '2023-05-01' })]]);
    expect(pushModeFor({ id: 'p', date: '2026-05-01' }, m, within)).toBe('upsert');
  });
});

describe('wipeAction', () => {
  const W = '2026-11-16T09:14:31.786+00:00';
  it('does nothing when the account was never wiped', () => {
    expect(wipeAction(null, null, null, true)).toEqual({ clear: false, seen: 'none' });
  });
  it('does nothing for a wipe this device already acted on (or did itself)', () => {
    expect(wipeAction(W, '2026-11-16T09:14:31.786Z', null, true).clear).toBe(false);
  });
  it('clears a device that knew the account before a newer wipe', () => {
    expect(wipeAction(W, 'none', '2026-11-16T09:20:00Z', true)).toEqual({ clear: true, seen: W });
    expect(wipeAction(W, '2026-11-01T00:00:00Z', null, true).clear).toBe(true);
  });
  it('first check: clears old data not synced since the wipe', () => {
    expect(wipeAction(W, null, '2026-11-16T09:00:00Z', true).clear).toBe(true);
    expect(wipeAction(W, null, null, true).clear).toBe(true);
  });
  it('first check: keeps data synced after the wipe, and empty devices', () => {
    expect(wipeAction(W, null, '2026-11-16T09:30:00Z', true).clear).toBe(false);
    expect(wipeAction(W, null, Date.parse('2026-11-16T09:30:00Z'), true).clear).toBe(false);
    expect(wipeAction(W, null, Date.parse('2026-11-16T09:00:00Z'), true).clear).toBe(true);
    expect(wipeAction(W, null, null, false).clear).toBe(false);
  });
});

import { settingsUnsynced } from './sync.js';
describe('settingsUnsynced (the "not synced" count)', () => {
  it('the same settings in a different key order are synced', () => {
    expect(settingsUnsynced({ rank:'Constable', service:'PC 7 (top)', taxCode:{ code:'1257L' } }, JSON.stringify({ taxCode:{ code:'1257L' }, service:'PC 7 (top)', rank:'Constable' }))).toBe(false);
  });
  it('a real change is not', () => {
    expect(settingsUnsynced({ rank:'Constable', service:'PC 6' }, JSON.stringify({ rank:'Constable', service:'PC 7 (top)' }))).toBe(true);
  });
  it('never synced counts; no settings at all does not', () => {
    expect(settingsUnsynced({ rank:'Constable' }, null)).toBe(true);
    expect(settingsUnsynced(null, null)).toBe(false);
  });
});

describe('stale copies never come back (pending set)', () => {
  const always = () => true;
  const e = (id, x = 1) => ({ id, date: '2026-11-01', hours133: x });

  it('does not upload a never-synced copy the person never touched', () => {
    const pending = new Set();
    const { toUpsert } = computeRowPushDiff([e('old1'), e('old2')], new Map(), pending);
    expect(toUpsert).toEqual([]);
  });

  it('uploads entries made on this device', () => {
    const pending = new Set(['new1']);
    const { toUpsert } = computeRowPushDiff([e('new1'), e('old1')], new Map(), pending);
    expect(toUpsert.map(x => x.id)).toEqual(['new1']);
  });

  it('still sends edits to rows already synced', () => {
    const synced = new Map([['a', JSON.stringify(e('a', 1))]]);
    const { toUpsert } = computeRowPushDiff([e('a', 2)], synced, new Set());
    expect(toUpsert.map(x => x.id)).toEqual(['a']);
  });

  it('without a pending set behaves as before', () => {
    const { toUpsert } = computeRowPushDiff([e('old1')], new Map(), null);
    expect(toUpsert.map(x => x.id)).toEqual(['old1']);
  });

  it('a removal on another device wins over a stale copy (incremental pull)', () => {
    const merged = applyRemoteDelta([e('a'), e('b')], [{ id: 'a', deleted: true }, { id: 'b', deleted: true }], new Map(), new Set(['b']));
    // a: stale copy, dropped. b: changed here (e.g. undo), kept to go back up.
    expect(merged.map(x => x.id)).toEqual(['b']);
  });

  it('a full pull drops stale copies the cloud does not have', () => {
    const merged = mergeRemoteRows([e('stale'), e('mine')], new Map(), new Map(), always, new Set(['mine']));
    expect(merged.map(x => x.id)).toEqual(['mine']);
  });

  it('today: Mac clears everything, phone with unsynced copies no longer re-uploads them', () => {
    const phone = [e('s1'), e('s2'), e('s3')];
    const pending = new Set(); // phone never created or edited these
    const merged = applyRemoteDelta(phone, phone.map(x => ({ id: x.id, deleted: true })), new Map(), pending);
    expect(merged).toEqual([]);
    expect(computeRowPushDiff(merged, new Map(), pending).toUpsert).toEqual([]);
  });
});

describe('trackPending', () => {
  const e = (id, x = 1) => ({ id, hours133: x });
  it('marks new and changed unsynced items, ignores unchanged and synced ones', () => {
    const pending = new Set();
    const prev = new Map([['a', JSON.stringify(e('a'))], ['b', JSON.stringify(e('b'))]]);
    const synced = new Map([['fromCloud', '{}']]);
    trackPending(pending, prev, [e('a'), e('b', 2), e('c'), e('fromCloud')], synced);
    expect([...pending].sort()).toEqual(['b', 'c']);
  });
  it('unmarks items no longer on the device and remembers the latest copy', () => {
    const pending = new Set(['gone', 'kept']);
    const prev = new Map();
    trackPending(pending, prev, [e('kept')], new Map());
    expect([...pending]).toEqual(['kept']);
    expect(prev.get('kept')).toBe(JSON.stringify(e('kept')));
  });
});
