/**
 * @file The single gatekeeper for `chrome.storage.local`. Every read and write
 * of settings and groups goes through here, so the stored data shape lives in
 * one place. No other module should touch `chrome.storage` directly.
 * @module lib/storage
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS, REPEATS } from "../config/constants.js";

/**
 * Serialise a read-modify-write against stored data.
 *
 * Every writer below re-reads the whole array, edits it, and writes it back, so
 * two overlapping writers both read the pre-edit array and the second one writes
 * the first one's change away. That is not hypothetical: `tabs.onUpdated` fires
 * for the URL, then the title, then `complete` — three runs of the same
 * follow-navigation handler for one page change, close enough together to
 * overlap. The lost update showed up as a followed group quietly staying on the
 * page you came from.
 *
 * Web Locks is the right tool because the racing writers are in *different
 * contexts* — the service worker, the popup, and the detail page — which a
 * module-level promise chain cannot see. Extension contexts share an origin, so
 * one named lock covers all three.
 *
 * The fallback chain is for environments without Web Locks (the Node tests).
 * It only serialises within one context, which is all a test process has.
 * @template T
 * @param {() => Promise<T>} fn The read-modify-write to run exclusively.
 * @returns {Promise<T>} Whatever `fn` returns.
 */
let writeChain = Promise.resolve();
function withWriteLock(fn) {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request("tabbit-storage", fn);
  }
  const run = writeChain.then(fn, fn);
  // Keep the chain alive after a rejection, or one thrown write deadlocks
  // every write that follows it.
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Fill in fields that older saved groups predate, so the rest of the app only
 * ever sees complete objects. Old tabs inherit their group's creation time.
 * @param {import("./models.js").TabGroup} g A group read from storage.
 * @returns {import("./models.js").TabGroup} The same group, normalized.
 */
function normalizeGroup(g) {
  return {
    ...g,
    pinned: g.pinned ?? false,
    lastOpenedAt: g.lastOpenedAt ?? null,
    tags: Array.isArray(g.tags) ? g.tags : [],
    archived: g.archived ?? false,
    archivedAt: g.archivedAt ?? null,
    archiveUnseen: g.archiveUnseen ?? false,
    restoredAt: g.restoredAt ?? null,
    followNavigation: g.followNavigation ?? false,
    repeat: g.repeat ?? "none",
    lastResetAt: g.lastResetAt ?? null,
    tabs: (g.tabs ?? []).map((t) => ({
      ...t,
      addedAt: t.addedAt ?? g.createdAt,
      done: t.done ?? false,
      lastOpenedAt: t.lastOpenedAt ?? null,
      note: t.note ?? "",
      preDoneIndex: t.preDoneIndex ?? null,
      originalUrl: t.originalUrl ?? null,
      originalTitle: t.originalTitle ?? null,
      syncedAt: t.syncedAt ?? null,
      scrollY: t.scrollY ?? 0,
      scrollPct: t.scrollPct ?? null,
    })),
  };
}

/**
 * Read every saved group.
 * @returns {Promise<import("./models.js").TabGroup[]>} The groups, normalized.
 */
export async function getGroups() {
  const raw = await chrome.storage.local.get(STORAGE_KEYS.GROUPS);
  return (raw[STORAGE_KEYS.GROUPS] ?? []).map(normalizeGroup);
}

/**
 * Read one group by id.
 * @param {string} id The group id.
 * @returns {Promise<import("./models.js").TabGroup|null>} The group, or null.
 */
export async function getGroup(id) {
  const groups = await getGroups();
  return groups.find((g) => g.id === id) ?? null;
}

/**
 * Read the saved settings, merged over the defaults so newly introduced keys
 * are always present.
 * @returns {Promise<import("./models.js").Settings>} The effective settings.
 */
export async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };
}

/**
 * Merge a partial patch into the stored settings.
 * @param {Partial<import("./models.js").Settings>} patch Fields to change.
 * @returns {Promise<import("./models.js").Settings>} The updated settings.
 */
export async function updateSettings(patch) {
  return withWriteLock(async () => {
    const current = await getSettings();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
    return next;
  });
}

/**
 * Read one group, change it, and write it back — all inside the lock.
 *
 * Prefer this to `getGroup` + mutate + {@link upsertGroup} whenever the change
 * depends on the current value. Locking `upsertGroup` alone is not enough: two
 * callers both read before either writes, so the second one's write replaces
 * the group with a copy that predates the first one's change. The read has to
 * be inside the same lock as the write, which means the mutation has to be too.
 * @param {string} id The group id.
 * @param {(group: import("./models.js").TabGroup) => void|boolean|Promise<void|boolean>} mutate
 *   Receives the freshly read group and edits it in place. Return `false` to
 *   abandon the write (nothing is stored).
 * @returns {Promise<import("./models.js").TabGroup|null>} The stored group, or
 *   null if the id was missing or the mutator abandoned the write.
 */
export async function updateGroup(id, mutate) {
  return withWriteLock(async () => {
    const groups = await getGroups();
    const i = groups.findIndex((g) => g.id === id);
    if (i === -1) return null;
    if (await mutate(groups[i]) === false) return null;
    await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
    return groups[i];
  });
}

/**
 * Insert a new group, or replace an existing one that has the same id.
 *
 * Safe for a group you built yourself (a new one, or a form's worth of edits
 * the user just made). If the new value is derived from the stored one, use
 * {@link updateGroup} instead — see the note there.
 * @param {import("./models.js").TabGroup} group The group to store.
 * @returns {Promise<import("./models.js").TabGroup>} The stored group.
 */
export async function upsertGroup(group) {
  return withWriteLock(async () => {
    const groups = await getGroups();
    const i = groups.findIndex((g) => g.id === group.id);
    if (i === -1) groups.push(group);
    else groups[i] = group;
    await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
    return group;
  });
}

/**
 * Put a group back at a given place in storage order — how an undone delete
 * returns a group to where it was. A group already stored under the same id
 * is replaced rather than duplicated (an Undo clicked twice, say).
 * @param {import("./models.js").TabGroup} group The group to store.
 * @param {number} index Where to put it; past the end appends.
 * @returns {Promise<void>}
 */
export async function insertGroupAt(group, index) {
  return withWriteLock(async () => {
    const groups = (await getGroups()).filter((g) => g.id !== group.id);
    groups.splice(Math.max(0, Math.min(index, groups.length)), 0, group);
    await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
  });
}

/**
 * Delete a group by id. No-op if the id is not found.
 * @param {string} id The group id.
 * @returns {Promise<void>}
 */
export async function deleteGroup(id) {
  return withWriteLock(async () => {
    const groups = await getGroups();
    const next = groups.filter((g) => g.id !== id);
    await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: next });
  });
}

/** Stable shape marker written into exports, so imports can sniff the file. */
const BACKUP_KIND = "tabbit-backup";

/**
 * Bundle all groups and settings into a JSON-serializable backup. Preview image
 * blobs live in IndexedDB and are NOT included; they regenerate the next time
 * each page is visited.
 * @returns {Promise<{kind: string, version: number, exportedAt: number, settings: import("./models.js").Settings, groups: import("./models.js").TabGroup[]}>}
 */
export async function exportData() {
  const [groups, settings] = await Promise.all([getGroups(), getSettings()]);
  return { kind: BACKUP_KIND, version: 1, exportedAt: Date.now(), settings, groups };
}

/**
 * Restore groups (and settings) from a backup produced by {@link exportData}.
 * By default imported groups are merged into the existing set, with an imported
 * group winning any id collision; pass `replace` to wipe and replace instead.
 * @param {*} payload The parsed backup object.
 * @param {{replace?: boolean}} [opts] Import mode.
 * @returns {Promise<{imported: number, total: number}>} Counts after import.
 */
export async function importData(payload, { replace = false } = {}) {
  if (!payload || payload.kind !== BACKUP_KIND || !Array.isArray(payload.groups)) {
    throw new Error("Not a valid Tabbit backup file.");
  }
  const incoming = payload.groups.map(normalizeGroup);

  const groups = await withWriteLock(async () => {
    let next;
    if (replace) {
      next = incoming;
    } else {
      const byId = new Map((await getGroups()).map((g) => [g.id, g]));
      for (const g of incoming) byId.set(g.id, g);
      next = [...byId.values()];
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: next });
    return next;
  });

  // Deliberately outside the lock above: `updateSettings` takes the same lock,
  // and Web Locks are not reentrant — requesting it while already holding it
  // would wait for a release that cannot come until the request returns.
  if (payload.settings) await updateSettings(payload.settings);
  return { imported: incoming.length, total: groups.length };
}

/**
 * Whether a group qualifies for automatic archiving: its deadline has passed
 * and every one of its (non-empty) tabs is done. Mirrors the user's chosen
 * policy "overdue + all done".
 * @param {import("./models.js").TabGroup} g The group.
 * @param {number} [now] Epoch ms treated as now.
 * @returns {boolean}
 */
export function isAutoArchivable(g, now = Date.now()) {
  return (
    !g.archived &&
    // A recurring group is never finished — being fully done just means this
    // cycle is done, so archiving it would delete the habit, not the backlog.
    g.repeat === "none" &&
    g.deadline != null &&
    g.deadline < now &&
    // Brought back after this deadline passed: the user wants it here, so the
    // next sweep must not take it away again.
    (g.restoredAt ?? 0) < g.deadline &&
    g.tabs.length > 0 &&
    g.tabs.every((t) => t.done)
  );
}

/**
 * The first tab in a group that isn't done yet, in storage (manual) order —
 * "where you left off".
 * @param {import("./models.js").TabGroup} g The group.
 * @returns {import("./models.js").SavedTab|null} The tab, or null if all done.
 */
export function nextUndoneTab(g) {
  return g.tabs.find((t) => !t.done) ?? null;
}

/**
 * Move a timestamp forward by one repeat period.
 * @param {number} ms Epoch ms to advance.
 * @param {string} repeat A {@link module:config/constants.REPEATS} key.
 * @returns {number} The advanced timestamp (unchanged for "none").
 */
function advanceByRepeat(ms, repeat) {
  const spec = REPEATS[repeat];
  if (!spec) return ms;
  if (spec.months) {
    const d = new Date(ms);
    const day = d.getDate();
    // Move on the 1st, then clamp: a plain setMonth would turn 31 Jan into
    // 3 Mar (Feb 31 overflows), and the anchor day would creep every cycle.
    d.setDate(1);
    d.setMonth(d.getMonth() + spec.months);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, lastDay));
    return d.getTime();
  }
  return spec.ms ? ms + spec.ms : ms;
}

/**
 * When a recurring group is next due to untick itself. Measured from the last
 * reset, or from creation if it has never reset.
 * @param {import("./models.js").TabGroup} g The group.
 * @returns {number} Epoch ms, or Infinity for non-recurring groups.
 */
export function nextResetAt(g) {
  if (!g.repeat || g.repeat === "none") return Infinity;
  return advanceByRepeat(g.lastResetAt ?? g.createdAt, g.repeat);
}

/**
 * Whether a recurring group's period has elapsed.
 * @param {import("./models.js").TabGroup} g The group.
 * @param {number} [now] Epoch ms treated as now.
 * @returns {boolean}
 */
export function isDueForReset(g, now = Date.now()) {
  return !g.archived && nextResetAt(g) <= now;
}

/**
 * Start a recurring group's next cycle in place: untick every tab, drop the
 * remembered pre-done positions, and roll the deadline forward past now so its
 * reminders have something to fire against again.
 * @param {import("./models.js").TabGroup} g The group to reset (mutated).
 * @param {number} [now] Epoch ms treated as now.
 * @returns {import("./models.js").TabGroup} The same group.
 */
export function applyRecurringReset(g, now = Date.now()) {
  for (const tab of g.tabs) {
    tab.done = false;
    tab.preDoneIndex = null;
  }
  g.lastResetAt = now;
  if (g.deadline != null) {
    let next = g.deadline;
    // Guard the loop: a bad repeat key would otherwise never advance.
    for (let i = 0; next <= now && i < 500; i += 1) {
      const moved = advanceByRepeat(next, g.repeat);
      if (moved === next) break;
      next = moved;
    }
    g.deadline = next;
  }
  return g;
}