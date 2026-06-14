/**
 * @file The single gatekeeper for `chrome.storage.local`. Every read and write
 * of settings and groups goes through here, so the stored data shape lives in
 * one place. No other module should touch `chrome.storage` directly.
 * @module lib/storage
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS } from "../config/constants.js";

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
    tabs: (g.tabs ?? []).map((t) => ({
      ...t,
      addedAt: t.addedAt ?? g.createdAt,
      done: t.done ?? false,
      lastOpenedAt: t.lastOpenedAt ?? null,
      note: t.note ?? "",
      preDoneIndex: t.preDoneIndex ?? null,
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
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

/**
 * Insert a new group, or replace an existing one that has the same id.
 * @param {import("./models.js").TabGroup} group The group to store.
 * @returns {Promise<import("./models.js").TabGroup>} The stored group.
 */
export async function upsertGroup(group) {
  const groups = await getGroups();
  const i = groups.findIndex((g) => g.id === group.id);
  if (i === -1) groups.push(group);
  else groups[i] = group;
  await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
  return group;
}

/**
 * Delete a group by id. No-op if the id is not found.
 * @param {string} id The group id.
 * @returns {Promise<void>}
 */
export async function deleteGroup(id) {
  const groups = await getGroups();
  const next = groups.filter((g) => g.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: next });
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

  let groups;
  if (replace) {
    groups = incoming;
  } else {
    const byId = new Map((await getGroups()).map((g) => [g.id, g]));
    for (const g of incoming) byId.set(g.id, g);
    groups = [...byId.values()];
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.GROUPS]: groups });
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
    g.deadline != null &&
    g.deadline < now &&
    g.tabs.length > 0 &&
    g.tabs.every((t) => t.done)
  );
}