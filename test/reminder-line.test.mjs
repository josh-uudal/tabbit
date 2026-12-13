// The reminder line's positions: each mode's reminders land where its curve says.
const { linePositions } = await import("../lib/reminder-line.js");
const { computeReminderTimes } = await import("../lib/reminders.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

const now = Date.parse("2026-12-14T09:00:00Z"), due = now + 4 * 86400000;
const at = (mode) => linePositions(now, due, computeReminderTimes(due, 3, mode, now));

check("consistency spreads evenly", at("consistency"), [25, 50, 75]);
check("quick lands early", at("quick"), [6.3, 25, 56.3]);
check("procrastinator lands late", at("procrastinator"), [50, 70.7, 86.6]);
check("times outside the line are clamped", linePositions(10, 20, [0, 15, 30]), [0, 50, 100]);
check("a zero-length line puts dots at the end", linePositions(10, 10, [10]), [100]);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
