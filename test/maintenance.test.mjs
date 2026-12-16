/**
 * @file Does an edit made while the hourly sweep is running survive it? The
 * sweep must judge and write each group as stored now, not as it was when the
 * sweep began.
 */

const tab = (done) => ({ id: "t1", url: "https://a.example/", title: "A", previewKey: null, done, note: "" });
const overdue = (id, extra = {}) => ({
  id, name: id, color: "blue", createdAt: Date.now() - 9e8, deadline: Date.now() - 1000,
  reminderMode: "consistency", reminderCount: 0, repeat: "none", tabs: [tab(true)], ...extra,
});
const store = { settings: {}, groups: [] };
const listeners = {};
const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
/** Runs once, while the sweep is busy clearing the first group's reminders. */
let midSweep = null;

globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => ({ [key]: structuredClone(store[key]) }),
      set: async (obj) => { Object.assign(store, structuredClone(obj)); },
    },
    onChanged: event("changed"),
  },
  alarms: {
    create: async () => {}, clear: async () => true, onAlarm: event("alarm"),
    getAll: async () => { const fn = midSweep; midSweep = null; await fn?.(); return []; },
  },
  runtime: { onInstalled: event("installed"), onStartup: event("startup"), onMessage: event("message") },
  commands: { onCommand: event("command") },
  tabs: { onActivated: event("activated"), onUpdated: event("updated"), onRemoved: event("removed") },
  windows: { onFocusChanged: event("focus"), WINDOW_ID_NONE: -1 },
};

const { updateGroup } = await import("../lib/storage.js");
await import("../background/service-worker.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};
const stored = (id) => store.groups.find((g) => g.id === id);

store.groups = [overdue("a"), overdue("b"), overdue("c")];
midSweep = async () => {
  await updateGroup("b", (g) => { g.tabs[0].done = false; });
  await updateGroup("c", (g) => { g.tabs[0].note = "keep me"; });
};
await listeners.startup();
check("a finished, overdue group is archived and announced", [stored("a").archived, stored("a").archiveUnseen], [true, true]);
check("a tab unticked mid-sweep stays unticked, and its group stays", [stored("b").tabs[0].done, stored("b").archived], [false, false]);
check("a note written mid-sweep survives the archive", [stored("c").tabs[0].note, stored("c").archived], ["keep me", true]);

store.groups = [overdue("a"), overdue("r", { repeat: "weekly" })];
midSweep = () => updateGroup("r", (g) => { g.tabs[0].note = "keep me"; });
await listeners.startup();
check("a repeating group resets and keeps a mid-sweep note",
  [stored("r").tabs[0].done, stored("r").tabs[0].note, stored("r").archived, stored("r").deadline > Date.now()],
  [false, "keep me", false, true]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
