/**
 * @file The shared group actions: which actions each surface lists, and that
 * archive and delete can be undone exactly, board place and reminders included.
 */

const store = { groups: [], settings: undefined };
const messages = [];

globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => ({ [key]: structuredClone(store[key]) }),
      set: async (obj) => { Object.assign(store, structuredClone(obj)); },
    },
  },
  runtime: { sendMessage: async (msg) => { messages.push(msg.type); } },
};

const {
  groupMenuItems, tabMenuItems, setGroupArchived, revertArchive,
  deleteGroupWithSnapshot, restoreDeletedGroup, autoArchiveNotice,
} = await import("../lib/group-actions.js");
const { insertGroupAt, isAutoArchivable, getGroups, getSettings, updateSettings } = await import("../lib/storage.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

/**
 * A group for seeding.
 * @param {string} id Group id.
 * @param {object} [extra] Fields to override.
 * @returns {object} A TabGroup-shaped object.
 */
const group = (id, extra = {}) => ({
  id, name: `Group ${id}`, color: "blue", createdAt: 1, deadline: Date.now() + 86400000,
  reminderMode: "consistency", reminderCount: 2, pinned: false, archived: false, archivedAt: null,
  tags: [], followNavigation: false, repeat: "none", lastResetAt: null, lastOpenedAt: null,
  tabs: [{ id: "t1", url: "https://a.example/", title: "A", previewKey: null, done: false }],
  ...extra,
});
const ids = (items) => items.map((i) => (i.divider ? "|" : i.id));
const labels = (items) => items.filter((i) => !i.divider).map((i) => i.label);

// --- which actions each surface lists ---------------------------------------
check("popup lists every action, delete last",
  ids(groupMenuItems(group("a"), "popup")), ["add", "pin", "follow", "archive", "open", "|", "delete"]);
check("the panel lists the same",
  ids(groupMenuItems(group("a"), "panel")), ["add", "pin", "follow", "archive", "open", "|", "delete"]);
check("the group page leaves out add and open",
  ids(groupMenuItems(group("a"), "page")), ["pin", "follow", "archive", "|", "delete"]);
check("labels for an ordinary group",
  labels(groupMenuItems(group("a"), "popup")),
  ["Add this tab", "Pin", "Follow navigation", "Archive", "Open group page", "Delete group"]);
check("labels flip with state",
  labels(groupMenuItems(group("a", { pinned: true, followNavigation: true }), "page")),
  ["Unpin", "Stop following", "Archive", "Delete group"]);
const archivedItems = groupMenuItems(group("a", { archived: true }), "panel");
check("an archived group can't be pinned and offers Restore",
  [ids(archivedItems).includes("pin"), archivedItems.find((i) => i.id === "restore")?.label], [false, "Restore"]);
check("each entry says what it will do, not just which toggle it is",
  ids(groupMenuItems(group("a", { pinned: true, followNavigation: true }), "page")),
  ["unpin", "unfollow", "archive", "|", "delete"]);
check("delete is marked dangerous",
  groupMenuItems(group("a"), "popup").find((i) => i.id === "delete").danger, true);
check("every item has an icon",
  groupMenuItems(group("a"), "popup").filter((i) => !i.divider).every((i) => i.icon.startsWith("<svg")), true);
check("tab menu", labels(tabMenuItems({ done: false })), ["Open", "Mark done", "Remove from group"]);
check("tab menu for a done tab", labels(tabMenuItems({ done: true })), ["Open", "Mark not done", "Remove from group"]);

// --- archive and undo -------------------------------------------------------
store.groups = [group("g1", { pinned: true }), group("g2")];
messages.length = 0;
const before = await setGroupArchived("g1", true);
let g1 = (await getGroups()).find((g) => g.id === "g1");
check("archiving stores it archived and unpinned", [g1.archived, g1.pinned, typeof g1.archivedAt], [true, false, "number"]);
check("archiving clears reminders", messages, ["CLEAR_REMINDERS"]);
check("it hands back the group as it was", [before.archived, before.pinned], [false, true]);
messages.length = 0;
await revertArchive(before);
g1 = (await getGroups()).find((g) => g.id === "g1");
check("undo puts it back as it was", [g1.archived, g1.pinned, g1.archivedAt], [false, true, null]);
check("undo reschedules reminders that are still ahead", messages, ["SCHEDULE_REMINDERS"]);

messages.length = 0;
await setGroupArchived("g2", true);
messages.length = 0;
await setGroupArchived("g2", false);
check("restoring reschedules reminders", messages, ["SCHEDULE_REMINDERS"]);
check("archiving a missing group does nothing", await setGroupArchived("nope", true), null);

// --- delete and undo --------------------------------------------------------
store.groups = [group("g1"), group("g2"), group("g3")];
await updateSettings({ boardGroupIds: ["g2", "g3"], boardCollapsedIds: ["g2"] });
messages.length = 0;
const snap = await deleteGroupWithSnapshot("g2");
check("deleting removes the group", (await getGroups()).map((g) => g.id), ["g1", "g3"]);
check("and takes it off the board", [(await getSettings()).boardGroupIds, (await getSettings()).boardCollapsedIds], [["g3"], []]);
check("and clears its reminders", messages, ["CLEAR_REMINDERS"]);
check("the snapshot knows where it was", [snap.index, snap.boardIndex, snap.collapsed], [1, 0, true]);
messages.length = 0;
await restoreDeletedGroup(snap);
check("undo puts it back in place", (await getGroups()).map((g) => g.id), ["g1", "g2", "g3"]);
check("and back on the board, folded",
  [(await getSettings()).boardGroupIds, (await getSettings()).boardCollapsedIds], [["g2", "g3"], ["g2"]]);
check("and reschedules its reminders", messages, ["SCHEDULE_REMINDERS"]);
check("deleting a missing group does nothing", await deleteGroupWithSnapshot("nope"), null);

store.groups = [group("g1"), group("g2")];
await updateSettings({ boardGroupIds: [], boardCollapsedIds: ["g2"] });
const foldedOnly = await deleteGroupWithSnapshot("g2");
await restoreDeletedGroup(foldedOnly);
check("undo re-folds a column even when the board list didn't hold it",
  (await getSettings()).boardCollapsedIds, ["g2"]);

// --- insertGroupAt ----------------------------------------------------------
store.groups = [group("g1")];
await insertGroupAt(group("g9"), 0);
await insertGroupAt(group("g9", { name: "again" }), 0);
check("insertGroupAt never duplicates", (await getGroups()).map((g) => `${g.id}:${g.name}`), ["g9:again", "g1:Group g1"]);
await insertGroupAt(group("g8"), 99);
check("an index past the end appends", (await getGroups()).map((g) => g.id), ["g9", "g1", "g8"]);

// --- groups the background sweep archived -------------------------------------
const finished = (id, extra = {}) => group(id, {
  deadline: Date.now() - 1000, reminderCount: 0,
  tabs: [{ id: "t1", url: "https://a.example/", title: "A", previewKey: null, done: true }], ...extra,
});
store.groups = [group("a", { archived: true })];
check("a group you archived yourself is no news", await autoArchiveNotice(), null);
store.groups = [finished("a", { archived: true, archiveUnseen: true })];
check("one is named", (await autoArchiveNotice()).message, 'Finished, so archived: "Group a"');
store.groups.push(finished("b", { archived: true, archiveUnseen: true }));
let notice = await autoArchiveNotice();
check("several are counted", notice.message, "Finished, so archived: 2 groups");
await notice.seen();
check("once seen, it stays quiet", [await autoArchiveNotice(), (await getGroups()).map((g) => g.archived)], [null, [true, true]]);
store.groups = [finished("a", { archived: true, archiveUnseen: true })];
await (await autoArchiveNotice()).restore();
let [back] = await getGroups();
check("Restore brings it back and ends the news", [back.archived, await autoArchiveNotice()], [false, null]);
check("and the next sweep leaves it alone", isAutoArchivable(back), false);
back.deadline = Date.now() + 1000;
check("until a later deadline passes too", isAutoArchivable(back, Date.now() + 2000), true);
store.groups = [finished("a")];
check("an overdue, finished group is swept", isAutoArchivable((await getGroups())[0]), true);
await revertArchive(await setGroupArchived("a", true));
check("undoing your own archive isn't undone by the sweep", isAutoArchivable((await getGroups())[0]), false);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
