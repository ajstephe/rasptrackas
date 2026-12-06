// Shared safety check behind every place remote data is allowed to
// overwrite something local: is there a real, unsynced local edit sitting
// on this item right now, or is it safe to take the remote copy?
//
// "Safe to take the remote copy" covers two genuinely different cases that
// are easy to conflate (conflating them was exactly the round-12 cold-start
// bug): a device with no local copy of this item at all (currentItem is
// null/undefined — nothing to protect), and a device that HAS a local copy
// but has never synced this id before (priorSyncedJson is undefined — a
// fresh sign-in, or the very first sync after install, not a pending
// edit). Only when priorSyncedJson is a real prior value that no longer
// matches the current local item is there something worth protecting.
export function hasNoPendingLocalEdit(currentItem, priorSyncedJson) {
  if (!currentItem) return true;
  if (priorSyncedJson === undefined) return true;
  if (priorSyncedJson === JSON.stringify(currentItem)) return true;
  // Same content with keys in a different order (e.g. settings rebuilt by
  // migrateSettings, or a field appended on another device) is not an edit:
  // treating it as one made a device ignore every later update from the
  // others and push its own copy back over them.
  try { return stableJSON(JSON.parse(priorSyncedJson)) === stableJSON(currentItem); } catch { return false; }
}

// Whether this device's settings still need to go up, for the "not synced"
// count. The same test pushSettingsChange uses to decide whether to push:
// a copy that only differs from the last one synced in key order is
// already in the cloud. A plain string compare here counted it as one
// change waiting for ever, which no sync could clear.
export function settingsUnsynced(current, lastSyncedJson) {
  if (!current) return false;
  if (lastSyncedJson == null) return true;
  return !hasNoPendingLocalEdit(current, lastSyncedJson);
}

// "Safe to take the remote copy" isn't the same question as "is this
// remote copy actually the newest one" — a real, live bug this app shipped
// for a while: Wipe All Data deletes the settings row, then pushes a fresh
// blank one; if that blank write's own realtime echo is delayed (a slow or
// inconsistent connection, or simply arriving after a person's very next
// edit already pushed something newer), hasNoPendingLocalEdit alone can't
// tell the two apart — the moment a newer push lands and updates what this
// device believes is "synced," an older, still-in-flight echo of the
// wipe's blank write suddenly looks "safe" too, since it now matches
// nothing to protect against, and gets applied — silently reverting a
// person's just-saved Rank/Pay Point back to blank right after they set
// it. Comparing each settings row's own updated_at against the newest one
// this device has actually seen (from either a push it made or an update
// it already accepted) closes that gap: an update whose timestamp isn't
// strictly newer than what's already been established is stale, full
// stop, regardless of what the content-equality check above would have
// allowed through.
export function isStaleSettingsUpdate(incomingUpdatedAt, lastKnownUpdatedAt) {
  if (!lastKnownUpdatedAt) return false;
  return new Date(incomingUpdatedAt).getTime() <= new Date(lastKnownUpdatedAt).getTime();
}

// "Safe to apply" (hasNoPendingLocalEdit) answers a different question than
// "does this actually change anything" — every settings push a device makes
// echoes straight back to that same device (pull-on-reconnect and realtime
// both have no way to exclude the client that made the write), so without
// this check, an incoming remote value that's already identical to current
// local settings still gets applied. For entries/toilTaken that's a harmless
// no-op re-render; for settings it visibly re-fires the "Saved" badge (a
// real UI change, not just a state update React can quietly bail out of,
// since migrateSettings/spreading always returns a new object even when
// every field is unchanged) — on literally every single edit, since the
// self-echo isn't a race, it's guaranteed. Only skip when the two are
// actually equivalent; a genuine change from elsewhere still applies.
// The theme follows the most recent pick on any device, whatever else is
// going on with the rest of the settings: each pick is stamped (themeAt),
// and a copy with no stamp (an older version of the app, which copied a
// device's own theme in on open) never beats a stamped one. Returns
// `base` with the winning theme, or `base` itself when it already has it.
// How far this device's clock is from the server's, in ms (add it to
// Date.now() to get server time). `serverIso` is the server's time read
// between `sentAt` and `receivedAt` (this device's clock), so it's compared
// with the midpoint. A slow round trip makes the reading unreliable: null.
export function clockOffsetFrom(serverIso, sentAt, receivedAt) {
  const server = Date.parse(serverIso);
  if (!Number.isFinite(server) || !(receivedAt >= sentAt) || receivedAt - sentAt > 10000) return null;
  return Math.round(server - (sentAt + receivedAt) / 2);
}

export function newestTheme(base, other) {
  if (!base || !other) return base;
  const a = Number(base.themeAt) || 0, b = Number(other.themeAt) || 0;
  if (!(b > a) || !other.theme) return base;
  if (base.theme === other.theme && base.themeAt === other.themeAt) return base;
  return { ...base, theme: other.theme, themeAt: other.themeAt };
}

export function remoteSettingsChanged(migratedRemote, currentSettings) {
  return stableJSON(migratedRemote) !== stableJSON(currentSettings);
}
// Key order varies with how a settings object was built (a field added on
// this device lands last, the migrated copy puts it in its own place), so
// compare with keys sorted.
export function stableJSON(v) {
  return JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x);
}

// Runs fn after whatever's still pending in chainMap[key], and leaves the
// new promise there for the next caller to chain after in turn — a tiny
// per-key mutex built out of promises rather than a real lock. This is what
// stops pushRowChanges' delete-then-fast-Undo race: without it, two calls
// for the same table could each read lastSyncedMap before the other had
// finished mutating it. fn runs regardless of whether the previous chain
// link resolved or rejected (`.then(fn, fn)`), and a rejection is caught
// before being stored back (`.catch(()=>{})`) so one failed call doesn't
// permanently wedge every later call for that key into never running.
export function chainSequential(chainMap, key, fn) {
  const previous = chainMap[key] || Promise.resolve();
  const chained = previous.then(fn, fn);
  chainMap[key] = chained.catch(() => {});
  return chained;
}

// What pushRowChanges needs to upload: local items whose JSON no longer
// matches what this device last believes it pushed (toUpsert), and ids
// this device used to track but no longer has locally (toDelete — a local
// deletion still waiting to be soft-deleted server-side).
//
// Deliberately naive about lastSyncedMap being empty: on a device with no
// sync history at all, every local item's JSON fails to match (there's
// nothing to match against), so every one of them comes back as needing
// upsert — including ones the caller may be about to overwrite with a
// pull that just hasn't reconciled them yet. This function can't tell
// that apart from a genuinely new item; only the caller can, by not
// calling this until the initial pull has actually finished (see
// initialSyncDoneRef in App.jsx). That's a caller responsibility, not a
// bug in the diff itself — it's exactly why the guard exists.
// On load: forget "synced" bookkeeping for items this device doesn't hold.
// Otherwise a device whose saved items lag its saved synced-list (closed
// mid-sync) reads the gap as local deletions and pushes them to the server.
export function dropUnheldSynced(lastSyncedMap, localItems) {
  const held = new Set(localItems.map(x => x.id));
  for (const id of [...lastSyncedMap.keys()]) if (!held.has(id)) lastSyncedMap.delete(id);
  return lastSyncedMap;
}

// Which never-synced items this device may upload. Only ones the person
// actually created, edited, restored or brought back on this device count
// (the "pending" set). Anything else that's here but has never been synced
// is a stale copy: left over from an earlier account, or a copy whose
// removal on another device this one missed. Uploading those is how
// cleared entries kept coming back from a phone that still held them.
// Without a pending set (null), every unsynced item goes up, as before.
const mayUpload = (id, lastSyncedMap, pending) => !pending || lastSyncedMap.has(id) || pending.has(id);

export function computeRowPushDiff(items, lastSyncedMap, pending = null) {
  const currentIds = new Set(items.map(it => it.id));
  const toUpsert = items.filter(it => lastSyncedMap.get(it.id) !== JSON.stringify(it) && mayUpload(it.id, lastSyncedMap, pending));
  const toDelete = Array.from(lastSyncedMap.keys()).filter(id => !currentIds.has(id));
  return { toUpsert, toDelete };
}

// Pure merge logic for reconciling a device's local rows (entries /
// toil_taken) against what was just pulled from Supabase. Extracted out of
// App.jsx's pullAndMergeRows so the decision logic — the part that's
// actually easy to get subtly wrong, as the neverSynced bug below proved —
// can be unit tested directly, without spinning up a fake Supabase client.
//
// Mutates lastSyncedMap in place (recording what's now known-synced) and
// returns the merged array, matching pullAndMergeRows' original inline
// behaviour exactly — this is a pure extraction, not a behaviour change.
//
// remoteMap is consumed: rows this device already has locally are deleted
// out of it as they're matched, exactly as pullAndMergeRows relied on, so
// what's left afterward is remote-only rows.
export function mergeRemoteRows(localItems, remoteMap, lastSyncedMap, isWithinCloudRetention, pending = null) {
  const merged = [];
  for (const localItem of localItems) {
    if (remoteMap.has(localItem.id)) {
      const remoteItem = remoteMap.get(localItem.id);
      const noPendingLocalEdit = hasNoPendingLocalEdit(localItem, lastSyncedMap.get(localItem.id));
      if (noPendingLocalEdit) {
        merged.push(remoteItem);
        lastSyncedMap.set(localItem.id, JSON.stringify(remoteItem));
      } else {
        merged.push(localItem);
      }
      remoteMap.delete(localItem.id);
    } else if (!lastSyncedMap.has(localItem.id)) {
      // Never synced and not in the cloud. Kept (and pushed shortly) only if
      // it was made or changed on this device; a stale copy is dropped.
      if (mayUpload(localItem.id, lastSyncedMap, pending)) merged.push(localItem);
    } else if (!isWithinCloudRetention(localItem.date)) {
      // Was synced before, now gone from the cloud — but this item is older
      // than the retention window, so its absence is expected (pruned for
      // storage, not a deletion on another device). Kept locally without
      // limit; not re-pushed either, since deliberately pruned data
      // shouldn't just reappear in the cloud on its own.
      merged.push(localItem);
    }
    // else: was synced before, still within the retention window, but gone
    // from the server now — genuinely deleted elsewhere, drop it.
  }
  for (const [id, remoteItem] of remoteMap) {
    // A remote-only row this device's lastSyncedMap already knows about
    // isn't a new row from elsewhere — it's one THIS device deleted
    // locally, whose soft-delete push (deliberately no retry queue) just
    // hasn't landed on the server yet. Pulling in that exact gap — a
    // realtime reconnect, or syncing right after deleting something — used
    // to resurrect it here and re-mark it synced, undoing the deletion for
    // good. A genuinely new row from another device was never in this
    // device's lastSyncedMap to begin with, so this only skips the case
    // it's meant to.
    if (lastSyncedMap.has(id)) continue;
    merged.push(remoteItem);
    lastSyncedMap.set(id, JSON.stringify(remoteItem));
  }
  return merged;
}

// Incremental counterpart to mergeRemoteRows, for a pull that asked only
// for rows changed since this device's cursor. The difference that matters:
// a row missing from a delta just means "unchanged", not "deleted
// elsewhere", so local items the delta doesn't mention are left exactly as
// they are. Deletions arrive as rows carrying deleted_at instead.
//
// deltaRows: [{ id, deleted, item }] — item is the decrypted row (unused
// when deleted). Rows that couldn't be decrypted are left out by the
// caller, the same "keep this device's copy" call the full pull makes.
// Mutates lastSyncedMap in place, like mergeRemoteRows.
export function applyRemoteDelta(localItems, deltaRows, lastSyncedMap, pending = null) {
  const merged = [...localItems];
  const indexOf = new Map(merged.map((it, i) => [it.id, i]));
  const dropped = new Set();
  for (const { id, deleted, item } of deltaRows) {
    const i = indexOf.get(id);
    if (deleted) {
      // Same rule as a full pull: only an item this device knows it synced
      // is gone for real. One it hasn't synced (a restore, or an Undo whose
      // re-upsert hasn't landed yet) stays and pushes back up.
      if (lastSyncedMap.has(id)) {
        if (i !== undefined) dropped.add(id);
        lastSyncedMap.delete(id);
      } else if (i !== undefined && !mayUpload(id, lastSyncedMap, pending)) {
        // A stale copy this device never synced or touched: the removal
        // elsewhere wins, rather than the copy going back up.
        dropped.add(id);
      }
      continue;
    }
    if (i !== undefined) {
      if (hasNoPendingLocalEdit(merged[i], lastSyncedMap.get(id))) {
        merged[i] = item;
        lastSyncedMap.set(id, JSON.stringify(item));
        dropped.delete(id);
      }
    } else if (!lastSyncedMap.has(id)) {
      // New from another device. (Known-synced but missing locally means
      // this device deleted it and the soft-delete push is still on its
      // way, the same case mergeRemoteRows skips.)
      indexOf.set(id, merged.length);
      merged.push(item);
      lastSyncedMap.set(id, JSON.stringify(item));
    }
  }
  return dropped.size ? merged.filter(it => !dropped.has(it.id)) : merged;
}

// A delta only carries soft-deletes. Rows removed outright (Wipe All Data
// on another device) just vanish, so each incremental pull also fetches the
// list of live ids, which is tiny next to the rows themselves, and applies
// the full pull's rule: synced before, inside the retention window, and no
// longer on the server means deleted elsewhere. Older items are expected
// to be missing (pruned) and stay.
export function findRemovedIds(localItems, liveIds, lastSyncedMap, isWithinCloudRetention) {
  return localItems
    .filter(it => lastSyncedMap.has(it.id) && !liveIds.has(it.id) && isWithinCloudRetention(it.date))
    .map(it => it.id);
}

// The other way round: live rows on the server that this device neither
// holds nor has ever synced. A delta only brings rows changed since the
// cursor, so if this device's copy was emptied while its pull cursor
// survived (a sync finishing just as the account signed out, say), the
// older rows never come back and the account looks empty here. Any such
// row means the delta can't be trusted, and the caller does a full pull.
// Rows this device has synced but no longer holds are left out: those are
// its own deletions still on their way up.
export function findMissingIds(localItems, liveIds, lastSyncedMap) {
  const have = new Set(localItems.map(it => it.id));
  return [...liveIds].filter(id => !have.has(id) && !lastSyncedMap.has(id));
}

// The live-id list only matters when something was removed outright, which
// is rare, so each pull first asks the server for just a count of live rows
// (headers only, no body). After the delta is applied, this device's synced
// set should match the server's live rows one for one, give or take rows
// pruned for age: those stay in lastSyncedMap here but are gone from the
// server, or are still on the server until the monthly prune gets to them.
// Either count matching means nothing was hard-deleted; anything else
// fetches the id list.
export function needsIdList(serverCount, localItems, lastSyncedMap, isWithinCloudRetention) {
  if (serverCount === lastSyncedMap.size) return false;
  const byId = new Map(localItems.map(it => [it.id, it]));
  let inWindow = 0;
  for (const id of lastSyncedMap.keys()) {
    const it = byId.get(id);
    if (!it || isWithinCloudRetention(it.date)) inWindow++;
  }
  return serverCount !== inWindow;
}

// The cursor is the newest server updated_at this device has pulled. The
// next pull asks for a little before it: Postgres stamps now() when a
// transaction starts, so a slow write can commit after a later one and
// land just behind a cursor that's already moved past it. Re-reading a few
// minutes of rows is harmless, since applying an unchanged row is a no-op.
export const PULL_OVERLAP_MS = 5 * 60 * 1000;
export function pullSince(cursor) {
  return new Date(Date.parse(cursor) - PULL_OVERLAP_MS).toISOString();
}
export function advanceCursor(cursor, rows) {
  let best = cursor ? Date.parse(cursor) : -Infinity;
  for (const r of rows) {
    const t = Date.parse(r.updated_at);
    if (t > best) best = t;
  }
  return best === -Infinity ? cursor : new Date(best).toISOString();
}

// A full pull every so often anyway: it's the only thing that notices a
// row hard-deleted from the server, and it repairs any drift the deltas
// can't see. Weekly keeps that to a handful of full downloads a month.
const FULL_PULL_EVERY_DAYS = 7;
export function needsFullPull(state, todayISO) {
  if (!state || !state.cursor || !state.fullAt) return true;
  return (Date.parse(todayISO) - Date.parse(state.fullAt)) / 86400000 >= FULL_PULL_EVERY_DAYS;
}

// Two devices editing settings at once used to be "last whole object wins":
// adding a deduction on one phone while changing the pay point on another
// lost one of the two. This merges field by field against the last copy both
// sides agreed on (`base`): anything this device changed since then is kept,
// anything it didn't touch takes the other device's value. Rank, pay point
// and their history move together as one field. The theme follows the most
// recent pick (newestTheme).
const SETTINGS_GROUPS = [['rank', 'service', 'payHistory']];
export function mergeSettings3(base, local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const b = base || {};
  const grouped = new Set(SETTINGS_GROUPS.flat());
  const units = [...SETTINGS_GROUPS, ...[...new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(b)])]
    .filter(k => !grouped.has(k) && k !== 'theme' && k !== 'themeAt').map(k => [k])];
  const out = {};
  for (const keys of units) {
    const pick = obj => keys.map(k => obj?.[k]);
    const localChanged = stableJSON(pick(local)) !== stableJSON(pick(b));
    const src = localChanged ? local : remote;
    for (const k of keys) if (src[k] !== undefined) out[k] = src[k];
  }
  if (local.theme !== undefined) { out.theme = local.theme; if (local.themeAt !== undefined) out.themeAt = local.themeAt; }
  return newestTheme(out, remote);
}

// Keeps the pending set (ids made or changed on this device that may go up
// even though they've never been synced) in step with local items. Any item
// whose content differs from the last render's copy is marked; items gone
// from this device are unmarked. prevJson maps id -> JSON as of the last
// call and is updated in place. Rows already synced aren't marked: they go up
// as edits anyway, and rows that arrived from the cloud must never count as
// made here, or a stale copy of them could be uploaded again later.
export function trackPending(pending, prevJson, items, lastSyncedMap) {
  const now = new Map();
  for (const it of items) {
    const j = JSON.stringify(it);
    now.set(it.id, j);
    if (prevJson.get(it.id) !== j && !lastSyncedMap.has(it.id)) pending.add(it.id);
  }
  for (const id of [...pending]) if (!now.has(id)) pending.delete(id);
  prevJson.clear();
  for (const [id, j] of now) prevJson.set(id, j);
  return pending;
}

// How an item goes up. An item this device has synced before is an edit
// and goes as an update, so a row removed outright on another device (Wipe
// All Data) is found missing rather than recreated by an upsert. Rows past
// the cloud retention window are pruned from the server on purpose, so an
// edit to one of those goes back up as an upsert.
export function pushModeFor(item, lastSyncedMap, isWithinCloudRetention) {
  if (!lastSyncedMap.has(item.id)) return 'upsert';
  // A row last synced with a date outside the retention window may have been
  // pruned from the server on purpose, so it goes up as an upsert even if
  // its date has since been moved inside the window.
  let prevDate = null;
  try { prevDate = JSON.parse(lastSyncedMap.get(item.id))?.date || null; } catch (_) {}
  if (prevDate && !isWithinCloudRetention(prevDate)) return 'upsert';
  return !item.date || isWithinCloudRetention(item.date) ? 'update' : 'upsert';
}

// What to do about Wipe All Data done on another device. serverWipedAt is
// the account's wipe time (null if never wiped); seen is the wipe time this
// device last acted on ('none' if it checked while there was none, null if
// it has never checked). A device that already knew about an earlier state
// and now sees a newer wipe clears its local copy rather than uploading it
// again. One that has never checked (just signed in, or first run of this
// check) clears only if it holds data and hasn't synced since the wipe.
export function wipeAction(serverWipedAt, seen, lastSyncedAt, hasLocalData) {
  if (!serverWipedAt) return { clear: false, seen: 'none' };
  const w = Date.parse(serverWipedAt);
  if (seen && seen !== 'none' && Date.parse(seen) === w) return { clear: false, seen };
  if (seen) return { clear: true, seen: serverWipedAt };
  const synced = typeof lastSyncedAt === 'number' ? lastSyncedAt : lastSyncedAt ? Date.parse(lastSyncedAt) : NaN;
  return { clear: !!hasLocalData && !(synced > w), seen: serverWipedAt };
}
