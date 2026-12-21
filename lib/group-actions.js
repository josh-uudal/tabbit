/**
 * @file The one list of group actions every surface offers (popup, side panel,
 * group page), and the behaviour behind the ones that hide or remove a group.
 * Each surface builds its menus and icons from {@link groupMenuItems}, so an
 * action can't be on one surface and missing from another; archive, restore
 * and delete live here so they clear reminders and keep an undo snapshot the
 * same way wherever they're clicked.
 * @module lib/group-actions
 */

import { getGroups, updateGroup, deleteGroup, insertGroupAt, getSettings, updateSettings } from "./storage.js";
import { unpinPreviews } from "./previews.js";

/**
 * One entry in an action menu, or a divider between entries.
 * @typedef {{id: string, label: string, icon: string, danger?: boolean}|{divider: true}} MenuItem
 */

/** Builds a 14px stroked icon from its path data. */
const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The icon for each action, shared by every surface's menus and buttons. */
export const ACTION_ICONS = {
  add: svg(`<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/>`),
  pin: svg(`<g transform="rotate(35 12 12)"><path d="M12 16v6M8 2h8M9.5 2v8L6 13.5V16h12v-2.5L14.5 10V2z"/></g>`),
  follow: svg(`<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>`),
  archive: svg(`<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>`),
  restore: svg(`<path d="M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8"/>`),
  open: svg(`<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>`),
  delete: svg(`<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>`),
  done: svg(`<path d="M20 6L9 17l-5-5"/>`),
  remove: svg(`<path d="M18 6L6 18M6 6l12 12"/>`),
  openTab: svg(`<path d="M7 17L17 7M9 7h8v8"/>`),
  moveUp: svg(`<path d="M12 19V5M6 11l6-6 6 6"/>`),
  moveDown: svg(`<path d="M12 5v14M6 13l6 6 6-6"/>`),
  more: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="5" cy="12" r="0.6"/><circle cx="12" cy="12" r="0.6"/><circle cx="19" cy="12" r="0.6"/></svg>`,
};

/**
 * The actions a group offers, in the one order every surface uses. The group
 * page leaves out *Add this tab* (it has its own *Add tabs*) and *Open group
 * page* (you're on it); an archived group isn't in the list pinning sorts, so
 * it has no Pin.
 *
 * Each entry's id says what it will do (`pin` or `unpin`, `follow` or
 * `unfollow`, `archive` or `restore`) rather than "flip whatever it is now":
 * a menu left open while the group changes elsewhere then does what it said.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {"popup"|"panel"|"page"} surface Where the menu shows.
 * @returns {MenuItem[]}
 */
export function groupMenuItems(group, surface) {
  const page = surface === "page";
  const items = [];
  if (!page) items.push({ id: "add", label: "Add this tab", icon: ACTION_ICONS.add });
  if (!group.archived) {
    items.push(group.pinned
      ? { id: "unpin", label: "Unpin", icon: ACTION_ICONS.pin }
      : { id: "pin", label: "Pin", icon: ACTION_ICONS.pin });
  }
  items.push(group.followNavigation
    ? { id: "unfollow", label: "Stop following", icon: ACTION_ICONS.follow }
    : { id: "follow", label: "Follow navigation", icon: ACTION_ICONS.follow });
  items.push(group.archived
    ? { id: "restore", label: "Restore", icon: ACTION_ICONS.restore }
    : { id: "archive", label: "Archive", icon: ACTION_ICONS.archive });
  if (!page) items.push({ id: "open", label: "Open group page", icon: ACTION_ICONS.open });
  items.push({ divider: true });
  items.push({ id: "delete", label: "Delete group", icon: ACTION_ICONS.delete, danger: true });
  return items;
}

/**
 * The actions one saved tab offers in the side panel's tab menu.
 * @param {import("./models.js").SavedTab} tab The tab.
 * @returns {MenuItem[]}
 */
export function tabMenuItems(tab) {
  return [
    { id: "open", label: "Open", icon: ACTION_ICONS.openTab },
    { id: "done", label: tab.done ? "Mark not done" : "Mark done", icon: ACTION_ICONS.done },
    { id: "remove", label: "Remove from group", icon: ACTION_ICONS.remove, danger: true },
  ];
}

/**
 * Whether a group's reminders should be running: it has some, and its
 * deadline is still ahead.
 * @param {import("./models.js").TabGroup} g The group.
 * @returns {boolean}
 */
function remindersDue(g) {
  return !g.archived && g.deadline != null && g.deadline > Date.now() && g.reminderCount > 0;
}

/**
 * Tell the service worker to schedule or clear a group's reminders so they
 * match its current state.
 * @param {import("./models.js").TabGroup} g The group as now stored.
 * @returns {Promise<void>}
 */
async function syncReminders(g) {
  if (remindersDue(g)) await chrome.runtime.sendMessage({ type: "SCHEDULE_REMINDERS", group: g });
  else await chrome.runtime.sendMessage({ type: "CLEAR_REMINDERS", groupId: g.id });
}

/**
 * Archive or restore a group. Archiving unpins it and clears its reminders;
 * restoring reschedules them when the deadline is still ahead.
 * @param {string} groupId The group's id.
 * @param {boolean} archived The new state.
 * @returns {Promise<import("./models.js").TabGroup|null>} The group as it was
 *   before (for {@link revertArchive}), or null if it no longer exists.
 */
export async function setGroupArchived(groupId, archived) {
  let before = null;
  const stored = await updateGroup(groupId, (g) => {
    before = structuredClone(g);
    g.archived = archived;
    g.archivedAt = archived ? Date.now() : null;
    g.archiveUnseen = false;
    if (archived) g.pinned = false;
    else g.restoredAt = Date.now();
  });
  if (!stored) return null;
  // Restoring a group with nothing to remind about sends nothing.
  if (archived || remindersDue(stored)) await syncReminders(stored);
  return before;
}

/**
 * Undo {@link setGroupArchived}: put back the archived and pinned state the
 * group had, and its reminders with it.
 * @param {import("./models.js").TabGroup} before The group as it was.
 * @returns {Promise<void>}
 */
export async function revertArchive(before) {
  const stored = await updateGroup(before.id, (g) => {
    g.archived = before.archived;
    g.archivedAt = before.archivedAt ?? null;
    g.pinned = before.pinned;
    if (!before.archived) g.restoredAt = Date.now();
  });
  if (stored) await syncReminders(stored);
}

/**
 * What to tell the user about groups the background sweep archived since they
 * last looked, ready for a surface's own toast. Null when there is no news.
 * The reason comes first, so a long group name is what gets cut short.
 * @returns {Promise<{message: string, restore: () => Promise<void>, seen: () => Promise<void>}|null>}
 */
export async function autoArchiveNotice() {
  const groups = (await getGroups()).filter((g) => g.archived && g.archiveUnseen);
  if (!groups.length) return null;
  return {
    message: `Finished, so archived: ${groups.length === 1 ? `"${groups[0].name}"` : `${groups.length} groups`}`,
    restore: async () => { for (const g of groups) await setGroupArchived(g.id, false); },
    seen: async () => { for (const g of groups) await updateGroup(g.id, (x) => { x.archiveUnseen = false; }); },
  };
}

/**
 * What an undone delete needs to put a group back where it was.
 * @typedef {object} DeletedGroup
 * @property {import("./models.js").TabGroup} group The group as stored.
 * @property {number} index Its place in storage order.
 * @property {number} boardIndex Its place on the group page's board, or -1.
 * @property {boolean} collapsed Whether its board column was folded.
 */

/**
 * Delete a group, keeping a snapshot that {@link restoreDeletedGroup} can put
 * back. It's a real delete, not a hidden one: the popup closes the moment you
 * click away, so a delete that only committed when its toast expired might
 * never commit. Previews stay pinned until {@link releaseDeletedGroup}.
 * @param {string} groupId The group's id.
 * @returns {Promise<DeletedGroup|null>} The snapshot, or null if it's gone.
 */
export async function deleteGroupWithSnapshot(groupId) {
  const groups = await getGroups();
  const index = groups.findIndex((g) => g.id === groupId);
  if (index === -1) return null;
  const settings = await getSettings();
  const snap = {
    group: structuredClone(groups[index]),
    index,
    boardIndex: settings.boardGroupIds.indexOf(groupId),
    collapsed: settings.boardCollapsedIds.includes(groupId),
  };
  await chrome.runtime.sendMessage({ type: "CLEAR_REMINDERS", groupId });
  await deleteGroup(groupId);
  if (snap.boardIndex !== -1 || snap.collapsed) {
    await updateSettings({
      boardGroupIds: settings.boardGroupIds.filter((id) => id !== groupId),
      boardCollapsedIds: settings.boardCollapsedIds.filter((id) => id !== groupId),
    });
  }
  return snap;
}

/**
 * Undo {@link deleteGroupWithSnapshot}: the group back at its place, on the
 * board where it was, and its reminders running again if they're still due.
 * @param {DeletedGroup} snap The snapshot.
 * @returns {Promise<void>}
 */
export async function restoreDeletedGroup(snap) {
  await insertGroupAt(snap.group, snap.index);
  if (snap.boardIndex !== -1 || snap.collapsed) {
    const settings = await getSettings();
    const board = settings.boardGroupIds.filter((id) => id !== snap.group.id);
    if (snap.boardIndex !== -1) board.splice(Math.min(snap.boardIndex, board.length), 0, snap.group.id);
    const collapsed = settings.boardCollapsedIds.filter((id) => id !== snap.group.id);
    if (snap.collapsed) collapsed.push(snap.group.id);
    await updateSettings({ boardGroupIds: board, boardCollapsedIds: collapsed });
  }
  if (remindersDue(snap.group)) await syncReminders(snap.group);
}

/**
 * Let a deleted group's previews go once its Undo has expired.
 * @param {DeletedGroup} snap The snapshot.
 * @returns {Promise<void>}
 */
export async function releaseDeletedGroup(snap) {
  await unpinPreviews(snap.group.tabs.map((t) => t.previewKey).filter(Boolean));
}
