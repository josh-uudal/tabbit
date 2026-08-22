/**
 * @file Does a group survive two writes landing at once?
 *
 * `syncTrackedTab` runs on `tabs.onUpdated`, which fires several times for one
 * navigation — once for the URL, again for the title, again at `complete`. Each
 * run does getGroup → mutate → upsertGroup with no serialisation, and
 * `upsertGroup` re-reads the whole groups array before writing it back. Two runs
 * overlapping means the second one's read predates the first one's write, so the
 * first one's change is written away.
 *
 * Storage is given a small latency here because `chrome.storage.local` has one
 * in the real browser; with an instant fake the interleaving never happens and
 * the bug hides.
 */

const store = { groups: [] };
const LATENCY = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => { await sleep(LATENCY); return { [key]: structuredClone(store[key]) }; },
      set: async (obj) => { await sleep(LATENCY); Object.assign(store, structuredClone(obj)); },
    },
  },
};

const { getGroup, upsertGroup, updateGroup } = await import("../lib/storage.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

const seed = () => {
  store.groups = [{
    id: "g1", name: "Udemy course", color: "blue",
    createdAt: Date.now(), deadline: null, reminderMode: "consistency",
    reminderCount: 0, pinned: false, archived: false, archivedAt: null,
    tags: [], followNavigation: true, repeat: "none", lastResetAt: null,
    lastOpenedAt: null,
    tabs: [{
      id: "t1", url: "https://www.udemy.com/course/x/learn/lecture/111",
      title: "Lecture 1", favIconUrl: "", previewKey: null,
      addedAt: Date.now(), done: false, note: "", preDoneIndex: null,
      lastOpenedAt: null, originalUrl: null, originalTitle: null,
      syncedAt: null, scrollY: 0,
    }],
  }];
};

const NEXT = "https://www.udemy.com/course/x/learn/lecture/222";

// --- what one navigation actually looks like ---------------------------------
// Event A carries the new URL; event B, milliseconds later, carries the new
// title. Both are the same handler, both changing the same group.
const writeUrl   = () => updateGroup("g1", (g) => { g.tabs[0].url = NEXT; });
const writeTitle = () => updateGroup("g1", (g) => { g.tabs[0].title = "Lecture 2"; });

seed();
await writeUrl();
await writeTitle();
check("sequential: the URL survives", store.groups[0].tabs[0].url, NEXT);
check("sequential: the title survives", store.groups[0].tabs[0].title, "Lecture 2");

seed();
await Promise.all([writeUrl(), writeTitle()]);
check("concurrent: the URL survives", store.groups[0].tabs[0].url, NEXT);
check("concurrent: the title survives", store.groups[0].tabs[0].title, "Lecture 2");

// Three at once, which is what one Udemy lecture change actually produces.
seed();
await Promise.all([
  writeUrl(),
  writeTitle(),
  updateGroup("g1", (g) => { g.tabs[0].scrollY = 400; }),
]);
check("three concurrent writers: URL survives", store.groups[0].tabs[0].url, NEXT);
check("three concurrent writers: title survives", store.groups[0].tabs[0].title, "Lecture 2");
check("three concurrent writers: scroll survives", store.groups[0].tabs[0].scrollY, 400);

// A mutator returning false must leave the store untouched.
seed();
await updateGroup("g1", (g) => { g.tabs[0].url = "https://evil.example/"; return false; });
check("an abandoned write stores nothing",
  store.groups[0].tabs[0].url, "https://www.udemy.com/course/x/learn/lecture/111");
check("a missing group reports null", await updateGroup("nope", () => {}), null);

// A throwing mutator must not wedge the lock for everyone behind it.
seed();
await updateGroup("g1", () => { throw new Error("boom"); }).catch(() => {});
await writeUrl();
check("a thrown mutator does not deadlock later writes",
  store.groups[0].tabs[0].url, NEXT);

// --- the pattern this API exists to replace ----------------------------------
// Kept as a demonstration: getGroup + mutate + upsertGroup reads outside the
// lock, so the second writer stores a copy taken before the first one saved.
// Locking upsertGroup alone does NOT fix this, which is why updateGroup exists.
seed();
await Promise.all([
  (async () => { const g = await getGroup("g1"); g.tabs[0].url = NEXT; await upsertGroup(g); })(),
  (async () => { const g = await getGroup("g1"); g.tabs[0].title = "Lecture 2"; await upsertGroup(g); })(),
]);
check("read-outside-the-lock still loses the URL (why updateGroup exists)",
  store.groups[0].tabs[0].url, "https://www.udemy.com/course/x/learn/lecture/111");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
