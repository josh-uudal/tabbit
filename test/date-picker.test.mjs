// The calendar's date arithmetic: which days a page shows, and paging by month.
const { monthDays, addMonths } = await import("../lib/date-picker.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};
const ymd = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

// December 2026 starts on a Tuesday.
check("a Sunday week starts on 29 Nov", ymd(monthDays(2026, 11, 0)[0]), "2026-11-29");
check("a Monday week starts on 30 Nov", ymd(monthDays(2026, 11, 1)[0]), "2026-11-30");
check("a month starting on the first weekday has no lead", ymd(monthDays(2026, 1, 0)[0]), "2026-2-1");
check("always six weeks", monthDays(2026, 1, 0).length, 42);
check("days are distinct across clock changes", new Set(monthDays(2026, 2, 0).map(ymd)).size, 42);
check("31 Jan plus a month is 28 Feb", ymd(addMonths(new Date(2026, 0, 31), 1)), "2026-2-28");
check("January back a month is last December", ymd(addMonths(new Date(2026, 0, 15), -1)), "2025-12-15");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
