// Collections: where you left off, what to resume, what to rediscover.
const { leftOffAt, collectionStatus, resumeTab, pickRandom, rediscoverPicks, rediscoverLine } =
  await import("../lib/collections.js");

const DAY = 86400000, now = Date.UTC(2026, 9, 2, 12);
const tab = (o = {}) => ({ id: "x", title: "T", originalTitle: null, scrollPct: null, note: "",
  done: false, addedAt: now - DAY, lastOpenedAt: null, ...o });
const g = (tabs) => ({ tabs });

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

// --- left off at ---------------------------------------------------------------
eq("a chapter in a followed title", leftOffAt(tab({ originalTitle: "One Piece Chapter 1127 | MANGA Plus", title: "One Piece Chapter 1128 | MANGA Plus" })), { text: "Ch. 1128", source: "title" });
eq("an episode", leftOffAt(tab({ originalTitle: "Syntax Ep. 811", title: "Syntax Ep. 812 — Vite" })).text, "Ep. 812");
eq("a volume", leftOffAt(tab({ originalTitle: "Vagabond vol 36", title: "Vagabond Volume 37" })).text, "Vol. 37");
eq("a decimal chapter", leftOffAt(tab({ originalTitle: "Inn 10.11", title: "The Wandering Inn Chapter 10.12" })).text, "Ch. 10.12");
eq("a hash number", leftOffAt(tab({ originalTitle: "xkcd: Bridge", title: "xkcd #3012" })).text, "#3012");
eq("no marker: the new words", leftOffAt(tab({ originalTitle: "xkcd: Bridge", title: "xkcd: Tasks" })), { text: "Tasks", source: "title" });
eq("reordered words say nothing", leftOffAt(tab({ originalTitle: "A B", title: "B A" })), null);
eq("a long diff is capped", leftOffAt(tab({ originalTitle: "x", title: "x " + "word ".repeat(20) })).text.length, 40);
eq("and ends in an ellipsis", leftOffAt(tab({ originalTitle: "x", title: "x " + "word ".repeat(20) })).text.endsWith("…"), true);
eq("never followed: not from the title", leftOffAt(tab({ title: "Ch. 5" })), null);
eq("scroll", leftOffAt(tab({ scrollPct: 42 })), { text: "42% read", source: "scroll" });
eq("scroll 0 says nothing", leftOffAt(tab({ scrollPct: 0 })), null);
eq("scroll 100 says nothing", leftOffAt(tab({ scrollPct: 100 })), null);
eq("note first line", leftOffAt(tab({ note: "\n at 38:12 \nmore" })), { text: "at 38:12", source: "note" });
eq("title beats scroll", leftOffAt(tab({ originalTitle: "Ch 1", title: "Ch 2", scrollPct: 50 })).source, "title");
eq("scroll beats note", leftOffAt(tab({ scrollPct: 50, note: "hi" })).source, "scroll");
eq("nothing at all", leftOffAt(tab()), null);

// --- status --------------------------------------------------------------------
eq("done is finished", collectionStatus(tab({ done: true }), true, now).label, "Finished");
eq("31 days unvisited is idle", collectionStatus(tab({ lastOpenedAt: now - 31 * DAY }), true, now).kind, "idle");
eq("never opened, added 31 days ago, is idle", collectionStatus(tab({ addedAt: now - 31 * DAY }), false, now).kind, "idle");
eq("following reads", collectionStatus(tab({ lastOpenedAt: now - DAY }), true, now).label, "Reading");
eq("a bookmark is saved", collectionStatus(tab({ lastOpenedAt: now - DAY }), false, now).label, "Saved");

// --- resume --------------------------------------------------------------------
eq("resume the latest visited undone", resumeTab(g([tab({ id: "a", lastOpenedAt: 5 }), tab({ id: "b", lastOpenedAt: 9 }), tab({ id: "c", lastOpenedAt: 20, done: true })])).id, "b");
eq("nothing visited: the first undone", resumeTab(g([tab({ id: "a", done: true }), tab({ id: "b" })])).id, "b");
eq("all done: no resume", resumeTab(g([tab({ done: true })])), null);

// --- random --------------------------------------------------------------------
eq("one tab: that tab", pickRandom(g([tab({ id: "a", lastOpenedAt: 9 })]), () => 0.99).id, "a");
eq("skips the one you just opened", pickRandom(g([tab({ id: "a", lastOpenedAt: 9 }), tab({ id: "b", lastOpenedAt: 1 })]), () => 0).id, "b");
eq("and the last of the pool is reachable", pickRandom(g([tab({ id: "a" }), tab({ id: "b" }), tab({ id: "c", lastOpenedAt: 3 })]), () => 0.99).id, "b");
eq("all done: picks among all", pickRandom(g([tab({ id: "a", done: true })]), () => 0).id, "a");
eq("empty: null", pickRandom(g([])), null);

// --- rediscover ----------------------------------------------------------------
const old = tab({ id: "o", addedAt: now - 40 * DAY });
eq("stale tabs are rediscovered", rediscoverPicks(g([old, tab({ id: "n" })]), now).map((t) => t.id), ["o"]);
eq("a future visit is not stale", rediscoverPicks(g([tab({ addedAt: now - 40 * DAY, lastOpenedAt: now + DAY })]), now), []);
eq("done tabs are not", rediscoverPicks(g([{ ...old, done: true }]), now), []);
eq("at most three", rediscoverPicks(g([1, 2, 3, 4, 5].map((i) => ({ ...old, id: String(i) }))), now).length, 3);
eq("a custom count", rediscoverPicks(g([1, 2, 3, 4, 5].map((i) => ({ ...old, id: String(i) }))), now, 2).length, 2);
eq("never opened line", rediscoverLine(tab({ addedAt: Date.now() - 45 * DAY })), "Saved 45d ago · never opened");
eq("opened line", rediscoverLine(tab({ lastOpenedAt: Date.now() - 45 * DAY })), "Opened 45d ago");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
