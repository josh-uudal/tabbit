// Departure status: the one place that decides how late a group is.
const { departureStatus, groupDeparture, isAllDone } = await import("../lib/departures.js");

const M = 60000, H = 60 * M, D = 24 * H;
const NOW = Date.parse("2026-10-02T14:02:00Z");
const at = (offset, allDone = false) => departureStatus({ deadline: NOW + offset, allDone }, NOW);
const pick = (d) => [d.kind, d.flap, d.clock, d.short];

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

// --- no deadline -------------------------------------------------------------
check("no deadline", pick(departureStatus({ deadline: null }, NOW)), ["none", "No deadline", "—", "—"]);
check("no deadline ignores allDone", departureStatus({ deadline: null, allDone: true }, NOW).kind, "none");

check("a deadline that isn't a number is no deadline, not NaN", pick(departureStatus({ deadline: "soon" }, NOW)), ["none", "No deadline", "—", "—"]);
check("nor is NaN itself", departureStatus({ deadline: NaN }, NOW).kind, "none");

// --- departed ----------------------------------------------------------------
check("all done before the deadline departs", pick(at(5 * H, true)), ["departed", "Done", "Done", "Done"]);
check("all done after the deadline still departs, not delayed", at(-3 * D, true).kind, "departed");

// --- delayed -----------------------------------------------------------------
check("deadline exactly now is delayed", pick(at(0)), ["delayed", "Overdue", "<1m late", "<1m late"]);
check("30s over", pick(at(-30 * 1000)), ["delayed", "Overdue", "<1m late", "<1m late"]);
check("15m over", at(-15 * M).short, "15m late");
check("2h15m over", pick(at(-(2 * H + 15 * M))), ["delayed", "Overdue", "2h 15m late", "2h late"]);
check("26h over", pick(at(-26 * H)), ["delayed", "Overdue", "1d 2h late", "1d late"]);
check("12 days over drops the hours", pick(at(-12 * D - 5 * H)), ["delayed", "Overdue", "12d late", "12d late"]);
check("400 days over stays short", at(-400 * D).clock, "400d late");
check("spoken overdue", at(-26 * H).spoken, "Overdue by 1 day 2 hours");

// --- boarding ----------------------------------------------------------------
check("17h58m left boards", pick(at(17 * H + 58 * M)), ["boarding", "Due soon", "17h 58m", "17h"]);
check("59s left", pick(at(59 * 1000)), ["boarding", "Due soon", "<1m", "<1m"]);
check("spoken boarding", at(17 * H + 58 * M).spoken, "Due in 17 hours 58 minutes");
check("spoken under a minute", at(59 * 1000).spoken, "Due in less than a minute");

// --- on time -----------------------------------------------------------------
check("exactly a day left is on time", pick(at(D)), ["ontime", "On track", "1d", "1d"]);
check("3d23h", pick(at(3 * D + 23 * H + 30 * M)), ["ontime", "On track", "3d 23h", "3d"]);
check("10 days drops the hours", at(10 * D + 3 * H).clock, "10d");
check("400 days left", at(400 * D).clock, "400d");
check("spoken whole days", at(2 * D).spoken, "Due in 2 days");

// --- from a group --------------------------------------------------------------
const tabs = (n, done) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, done: i < done }));
check("isAllDone needs at least one tab", isAllDone({ tabs: [] }), false);
check("isAllDone when every tab is done", isAllDone({ tabs: tabs(3, 3) }), true);
check("isAllDone false with one left", isAllDone({ tabs: tabs(3, 2) }), false);
check("empty group with a deadline is not departed",
  groupDeparture({ deadline: NOW + 2 * H, tabs: [] }, NOW).kind, "boarding");
check("finished group with a deadline departs",
  groupDeparture({ deadline: NOW - 2 * H, tabs: tabs(2, 2) }, NOW).kind, "departed");

// --- collections: time since the last visit ------------------------------------
const { visitStatus, compareDepartures, IDLE_AFTER_MS } = await import("../lib/departures.js");
const seen = (ago) => visitStatus(NOW - ago, NOW);
const vpick = (v) => [v.kind, v.short, v.flap];
check("never opened", vpick(visitStatus(null, NOW)), ["never", "New", ""]);
check("never opened is spoken", visitStatus(null, NOW).spoken, "Never opened");
check("a month away is idle", seen(31 * D).flap, "Idle");
check("30s ago is now", vpick(seen(30 * 1000)), ["recent", "Now", ""]);
check("just now is spoken", seen(30 * 1000).spoken, "Visited just now");
check("45m ago", seen(45 * M).short, "45m");
check("2h ago", vpick(seen(2 * H + 10 * M)), ["recent", "2h", ""]);
check("2h ago is spoken", seen(2 * H).spoken, "Last visited 2 hours ago");
check("12 days ago is still recent", vpick(seen(12 * D)), ["recent", "12d", ""]);
check("30 days ago is idle", vpick(seen(IDLE_AFTER_MS)), ["idle", "30d", "Idle"]);
check("a visit stamped in the future reads as now", seen(-5 * M).short, "Now");

// --- ordering departures -------------------------------------------------------
const grp = (id, deadline, done = 0, n = 2) => ({ id, deadline, tabs: tabs(n, done) });
const order = (list) => [...list].sort((a, b) => compareDepartures(a, b, NOW)).map((x) => x.id);
check("soonest first", order([grp("later", NOW + 3 * D), grp("soon", NOW + H), grp("late", NOW - D)]),
  ["late", "soon", "later"]);
check("finished groups go last, however early their deadline",
  order([grp("finished", NOW - 5 * D, 2), grp("live", NOW + 2 * D)]), ["live", "finished"]);

// --- the exact departure time ----------------------------------------------------
const { departureTime } = await import("../lib/departures.js");
check("no deadline has no time", departureTime(null, "en-GB"), "No deadline");
check("a deadline reads as a due time",
  departureTime(Date.parse("2026-10-03T08:00:00"), "en-GB"), "Due Sat 3 Oct, 08:00");

// The timer circle: share of the run-up left, on --dep-left.
{
  const { paintDeparture } = await import("../lib/departures.js");
  const ring = (group) => {
    const props = {};
    const el = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v; } },
      classList: { add() {} }, setAttribute() {}, replaceChildren() {}, textContent: "" };
    paintDeparture(el, { tabs: [{ done: false }], createdAt: NOW - 3 * D, ...group }, "short", { now: NOW });
    return props["--dep-left"];
  };
  check("ring: a quarter of the run-up left", ring({ deadline: NOW + D }), "25");
  check("ring: a reset restarts the run-up", ring({ deadline: NOW + D, lastResetAt: NOW - D }), "50");
  check("ring: overdue reads full", ring({ deadline: NOW - H }), "100");
  check("ring: no deadline reads empty", ring({ deadline: null }), "0");
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
