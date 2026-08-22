// Exercise the recurrence + continue helpers against a fake chrome.storage.
globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {} } } };
const { nextResetAt, isDueForReset, applyRecurringReset, nextUndoneTab, isAutoArchivable } =
  await import("../lib/storage.js");

const DAY = 86400000;
const group = (over = {}) => ({
  id: "g", name: "Manga", createdAt: Date.parse("2026-08-01T09:00:00Z"),
  deadline: null, repeat: "none", lastResetAt: null, archived: false,
  reminderCount: 3, tabs: [], ...over,
});
const tabs = (n, doneCount) =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, done: i < doneCount, preDoneIndex: i }));

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

// --- nextUndoneTab -----------------------------------------------------------
check("next undone is the first unticked", nextUndoneTab(group({ tabs: tabs(5, 2) }))?.id, "t2");
check("all done -> null", nextUndoneTab(group({ tabs: tabs(3, 3) })), null);
check("empty group -> null", nextUndoneTab(group({ tabs: [] })), null);

// --- nextResetAt / isDueForReset --------------------------------------------
const created = Date.parse("2026-08-01T09:00:00Z");
check("none never resets", nextResetAt(group()), Infinity);
check("weekly counts from createdAt",
  new Date(nextResetAt(group({ repeat: "weekly" }))).toISOString(),
  new Date(created + 7 * DAY).toISOString());
check("weekly counts from lastResetAt when set",
  new Date(nextResetAt(group({ repeat: "weekly", lastResetAt: created + 30 * DAY }))).toISOString(),
  new Date(created + 37 * DAY).toISOString());
// 31 Jan + 1 month must clamp to the last day of Feb, not overflow into March.
check("monthly clamps to short months",
  new Date(nextResetAt(group({ repeat: "monthly", lastResetAt: Date.parse("2026-01-31T09:00:00Z") }))).toISOString().slice(0, 10),
  "2026-02-28");
check("monthly keeps the anchor day on long months",
  new Date(nextResetAt(group({ repeat: "monthly", lastResetAt: Date.parse("2026-03-31T09:00:00Z") }))).toISOString().slice(0, 10),
  "2026-04-30");
check("monthly is stable mid-month",
  new Date(nextResetAt(group({ repeat: "monthly", lastResetAt: Date.parse("2026-03-15T09:00:00Z") }))).toISOString().slice(0, 10),
  "2026-04-15");
check("monthly crosses a year boundary",
  new Date(nextResetAt(group({ repeat: "monthly", lastResetAt: Date.parse("2026-12-15T09:00:00Z") }))).toISOString().slice(0, 10),
  "2027-01-15");
check("not due before the period", isDueForReset(group({ repeat: "weekly" }), created + 6 * DAY), false);
check("due after the period", isDueForReset(group({ repeat: "weekly" }), created + 8 * DAY), true);
check("archived groups never reset",
  isDueForReset(group({ repeat: "weekly", archived: true }), created + 8 * DAY), false);

// --- applyRecurringReset -----------------------------------------------------
const g1 = group({ repeat: "weekly", tabs: tabs(4, 4), deadline: created + 2 * DAY });
const now = created + 9 * DAY;
applyRecurringReset(g1, now);
check("reset unticks every tab", g1.tabs.map((t) => t.done), [false, false, false, false]);
check("reset clears preDoneIndex", g1.tabs.map((t) => t.preDoneIndex), [null, null, null, null]);
check("reset stamps lastResetAt", g1.lastResetAt, now);
check("deadline rolls past now", g1.deadline > now, true);
check("deadline lands on a week boundary",
  (g1.deadline - (created + 2 * DAY)) % (7 * DAY), 0);

// a long-abandoned group should catch up in one pass, not loop forever
const g2 = group({ repeat: "daily", tabs: tabs(2, 2), deadline: created });
applyRecurringReset(g2, created + 400 * DAY);
check("stale deadline catches up", g2.deadline > created + 400 * DAY, true);

// no deadline -> nothing to roll
const g3 = group({ repeat: "daily", tabs: tabs(2, 2) });
applyRecurringReset(g3, now);
check("no deadline stays null", g3.deadline, null);

// --- interaction with auto-archive ------------------------------------------
const overdueDone = { repeat: "none", deadline: created, tabs: tabs(3, 3) };
check("non-recurring overdue+done archives",
  isAutoArchivable(group(overdueDone), now), true);
check("recurring overdue+done does NOT archive",
  isAutoArchivable(group({ ...overdueDone, repeat: "weekly" }), now), false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
