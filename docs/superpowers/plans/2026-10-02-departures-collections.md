# Departures — Collections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give groups without a deadline ("collections") their own clock and tools: a last-visit board in the header, "Left off at" on each tab, *Resume* and *Open a random one*, and a Rediscover shelf for bookmark collections.

**Architecture:** One new pure module, `lib/collections.js`, decides everything about a collection's tabs (where you left off, status, which one to resume, random and rediscover picks); `lib/departures.js` gains `paintVisit`, the visit twin of `paintDeparture`, so the existing once-a-second ticker repaints visits too. The group page, rail and popup only render what those return. The service worker additionally records how far down a followed page you scrolled, as a percentage.

**Tech Stack:** Chrome MV3, plain ES modules, no build. Node tests (`node test/*.test.mjs`), browser harness (`test/harness.html?surface=modal|popup&run=1`).

**Spec:** `docs/superpowers/specs/2026-10-02-departures-design.md` — *Full redesign*, item 3. Mockups: canvas rows C-Collection, C-Following, C-Stash.

## Global Constraints

- Same branch (`departures-foundation`); the executor does not commit — the user commits from the messages given.
- A *collection* is a group with `deadline == null`. A *following* collection has `followNavigation: true`; a *bookmark* collection has it off.
- Idle means 30 days: reuse `IDLE_AFTER_MS` from `lib/departures.js`, never a new constant.
- Colours only from tokens; new token `--status-idle: #C9A45C` (the mockups' idle colour). Amber stays for actions and boarding only.
- Type sizes only from the `--text-*` scale.
- Labels sentence case in markup, CSS uppercases (flaps, status cells).
- Page text from the web (titles, notes) is escaped (`escapeHtml`) or set via `textContent`, never raw `innerHTML`.
- Harness: refresh changed files with `fetch(f, {cache: "reload"})` before a run.

## Review Focus

1. **A header element switching kinds.** Giving a collection a deadline (or removing it) while the page is open must not leave `data-dep-*` on an element now showing a visit — the ticker would paint a departure over it. `paintVisit` clears `data-dep-*`, `paintDeparture` clears `data-visit-*`. Test in Task 2.
2. **A followed title that changed without a chapter marker** (site renamed, "xkcd: Bridge" → "xkcd: Tasks") shows the differing words, capped at 40 characters; a title that only reordered words shows nothing from the title and falls through to scroll/note. Test in Task 1.
3. **Random with one tab, or with every tab done.** One tab → that tab (excluding the last-opened one must never leave nothing); all done → picks among all. Test in Task 1.
4. **A visit stamped in the future** (another machine's clock) is not stale and never shows on Rediscover. Test in Task 1.
5. **Markup in a page title** ("<img src=x onerror=…>") in the Left-off text or a Rediscover card renders as text. Test in Task 4.

---

### Task 1: `lib/collections.js` — the pure decisions

**Files:**
- Create: `lib/collections.js`
- Test: `test/collections.test.mjs` (same tiny runner style as `test/departures.test.mjs`)

**Interfaces:**
- Consumes: `IDLE_AFTER_MS` from `lib/departures.js`; `relativeTime` from `lib/format.js`.
- Produces:
  - `leftOffAt(tab) → {text: string, source: "title"|"scroll"|"note"} | null`
  - `collectionStatus(tab, following, now = Date.now()) → {kind: "finished"|"idle"|"active", label: "Finished"|"Idle"|"Reading"|"Saved"}`
  - `resumeTab(group) → SavedTab | null`
  - `pickRandom(group, random = Math.random) → SavedTab | null`
  - `rediscoverPicks(group, now = Date.now(), count = 3, random = Math.random) → SavedTab[]`
  - `rediscoverLine(tab, now = Date.now()) → string`

Rules the tests pin:

- `leftOffAt`, first that applies:
  1. **title** — only when `originalTitle` is set and differs from `title`. A marker in `title` matching `/\b(chapter|ch|episode|ep|volume|vol|part|lecture)\.?\s*(\d+(?:\.\d+)?)/i` or `/#(\d+)/` becomes `Ch. 1128`, `Ep. 812`, `Vol. 37`, `Part 5`, `Lecture 6`, `#3012` (chapter/ch → "Ch.", episode/ep → "Ep.", volume/vol → "Vol."). Otherwise the words of `title` not present in `originalTitle` (split on whitespace and `|·–—:-`), joined by a space, capped at 40 characters including a trailing "…"; empty → fall through.
  2. **scroll** — `scrollPct` between 1 and 99 → `"42% read"`.
  3. **note** — the first non-empty line of `note`, trimmed, capped at 40 with "…".
  4. else `null`.
- `collectionStatus`: done → finished/"Finished"; `(lastOpenedAt ?? addedAt)` at least `IDLE_AFTER_MS` before `now` → idle/"Idle"; else active, labelled "Reading" when `following`, "Saved" when not.
- `resumeTab`: the undone tab with the greatest `lastOpenedAt`; if no undone tab has been opened, the first undone tab; no undone tab → null.
- `pickRandom`: pool = undone tabs, or every tab when all are done; with more than one in the pool, drop the one with the greatest `lastOpenedAt`; empty group → null. Index = `Math.floor(random() * pool.length)`.
- `rediscoverPicks`: undone tabs whose `(lastOpenedAt ?? addedAt)` is at least `IDLE_AFTER_MS` before `now` (a future stamp is never stale); shuffled with `random` (Fisher–Yates), first `count`.
- `rediscoverLine`: never opened → `"Saved " + relativeTime(addedAt) + " · never opened"` ("Saved 45d ago · never opened"); opened → `"Opened " + relativeTime(lastOpenedAt)`.

- [ ] **Step 1: Write the failing tests** — `test/collections.test.mjs`, at least:

```js
const DAY = 86400000, now = Date.UTC(2026, 9, 2, 12);
const tab = (o = {}) => ({ id: "x", title: "T", originalTitle: null, scrollPct: null, note: "",
  done: false, addedAt: now - DAY, lastOpenedAt: null, ...o });

eq("a chapter in a followed title", leftOffAt(tab({ originalTitle: "One Piece Chapter 1127 | MANGA Plus", title: "One Piece Chapter 1128 | MANGA Plus" })), { text: "Ch. 1128", source: "title" });
eq("an episode", leftOffAt(tab({ originalTitle: "Syntax Ep. 811", title: "Syntax Ep. 812 — Vite" })).text, "Ep. 812");
eq("a hash number", leftOffAt(tab({ originalTitle: "xkcd: Bridge", title: "xkcd #3012" })).text, "#3012");
eq("no marker: the new words", leftOffAt(tab({ originalTitle: "xkcd: Bridge", title: "xkcd: Tasks" })), { text: "Tasks", source: "title" });
eq("reordered words say nothing", leftOffAt(tab({ originalTitle: "A B", title: "B A" })), null);
eq("a long diff is capped", leftOffAt(tab({ originalTitle: "x", title: "x " + "word ".repeat(20) })).text.length, 40);
eq("never followed: not from the title", leftOffAt(tab({ title: "Ch. 5" })), null);
eq("scroll", leftOffAt(tab({ scrollPct: 42 })), { text: "42% read", source: "scroll" });
eq("scroll 0 says nothing", leftOffAt(tab({ scrollPct: 0 })), null);
eq("note first line", leftOffAt(tab({ note: "\n at 38:12 \nmore" })), { text: "at 38:12", source: "note" });
eq("title beats scroll", leftOffAt(tab({ originalTitle: "Ch 1", title: "Ch 2", scrollPct: 50 })).source, "title");

eq("done is finished", collectionStatus(tab({ done: true }), true, now).label, "Finished");
eq("31 days unvisited is idle", collectionStatus(tab({ lastOpenedAt: now - 31 * DAY }), true, now).kind, "idle");
eq("never opened, added 31 days ago, is idle", collectionStatus(tab({ addedAt: now - 31 * DAY }), false, now).kind, "idle");
eq("following reads", collectionStatus(tab({ lastOpenedAt: now - DAY }), true, now).label, "Reading");
eq("a bookmark is saved", collectionStatus(tab({ lastOpenedAt: now - DAY }), false, now).label, "Saved");

const g = (tabs) => ({ tabs });
eq("resume the latest visited undone", resumeTab(g([tab({ id: "a", lastOpenedAt: 5 }), tab({ id: "b", lastOpenedAt: 9 }), tab({ id: "c", lastOpenedAt: 20, done: true })])).id, "b");
eq("nothing visited: the first undone", resumeTab(g([tab({ id: "a", done: true }), tab({ id: "b" })])).id, "b");
eq("all done: no resume", resumeTab(g([tab({ done: true })])), null);

eq("one tab: that tab", pickRandom(g([tab({ id: "a", lastOpenedAt: 9 })]), () => 0.99).id, "a");
eq("skips the one you just opened", pickRandom(g([tab({ id: "a", lastOpenedAt: 9 }), tab({ id: "b", lastOpenedAt: 1 })]), () => 0).id, "b");
eq("all done: picks among all", pickRandom(g([tab({ id: "a", done: true })]), () => 0).id, "a");
eq("empty: null", pickRandom(g([])), null);

const old = tab({ id: "o", addedAt: now - 40 * DAY });
eq("stale tabs are rediscovered", rediscoverPicks(g([old, tab({ id: "n" })]), now).map((t) => t.id), ["o"]);
eq("a future visit is not stale", rediscoverPicks(g([tab({ addedAt: now - 40 * DAY, lastOpenedAt: now + DAY })]), now), []);
eq("done tabs are not", rediscoverPicks(g([{ ...old, done: true }]), now), []);
eq("at most three", rediscoverPicks(g([1, 2, 3, 4, 5].map((i) => ({ ...old, id: String(i) }))), now).length, 3);
eq("never opened line", rediscoverLine(tab({ addedAt: Date.now() - 45 * DAY })), "Saved 45d ago · never opened");
eq("opened line", rediscoverLine(tab({ lastOpenedAt: Date.now() - 45 * DAY })), "Opened 45d ago");
```

- [ ] **Step 2: Run, expect FAIL** — `node test/collections.test.mjs` → cannot find module `../lib/collections.js`.
- [ ] **Step 3: Implement the six exports in `lib/collections.js`** with JSDoc in the house style (see `lib/departures.js`).
- [ ] **Step 4: Run, expect PASS** — `node test/collections.test.mjs` → all passed; `node test/departures.test.mjs` still 40/40.
- [ ] **Step 5: Commit** — `feat: decide where a collection left off, what to resume and what to rediscover`

### Task 2: Visits on the board — `paintVisit`, scroll %, the collection header

**Files:**
- Modify: `lib/departures.js` (Visit gets `flap`; add `paintVisit`; `paint`/`refreshDepartures` aware of visits)
- Modify: `lib/models.js` (`scrollPct: null` on SavedTab + typedef), `lib/storage.js` (`normalizeGroup`: `scrollPct: t.scrollPct ?? null`)
- Modify: `background/service-worker.js` (`scrollReporter` sends `pct`; `saveScrollPosition` stores it; following to a new page resets `scrollPct = null`)
- Modify: `modal/modal.html`, `modal/modal.js`, `modal/modal.css`, `config/tokens.css`
- Test: `test/departures.test.mjs`, `test/flows.modal.js`

**Interfaces:**
- Consumes: `resumeTab`, `pickRandom` (Task 1).
- Produces:
  - `visitStatus(...)` result gains `flap: "New" | "Standby" | "Idle"` (never / recent / idle).
  - `paintVisit(el, lastOpenedAt, as, { flip = false, now = Date.now() } = {})`, `as` ∈ `"short" | "flap" | "tiles"`: text is `short`, `flap`, or `clock`; sets classes `dep dep-${as}`, `data-visit-as`, `data-visit-at` (`""` for null), `data-kind`, `title` = spoken; tiles get `role="img"` + `aria-label`. Removes any `data-dep-as/-deadline/-all-done`; `paintDeparture` likewise removes `data-visit-as/-at`. `refreshDepartures(root, now)` repaints `[data-visit-as]` too.
  - Modal: `#m-random` button ("Open a random one"), `#m-progress-label` on the progress block's label.
  - `scrollReporter` message: `{ type: "SCROLL_POSITION", y, pct }`, `pct = Math.round(100 * scrollY / max(1, scrollHeight − innerHeight))` clamped 0–100.

Header for a collection (`deadline == null`), from the C-Collection mockup:
- dep-block: `#m-dep-label` = `visit.spoken` ("Last visited 2 hours ago" / "Never opened"); `#m-dep-flap` and `#m-dep-tiles` painted with `paintVisit` from `group.lastOpenedAt` (tiles flip on first load like departures).
- progress block: label `Collection`; `#m-progress-text` = `"8 tabs · follows navigation"` or `"23 tabs · bookmarks"` (singular "1 tab"); `#m-progress` empty.
- `#m-continue`: following with `resumeTab` → label "Resume {title}" (title cut to 24 characters with "…"; full title in `title`), opens it like Continue; bookmark collection → hidden.
- `#m-random`: shown for collections, hidden for departures and on the board; opens `pickRandom(group)` through `openTab`, then selects it. Ghost style; primary (amber) when `#m-continue` is hidden.
- Flap kinds: `.dep-flap[data-kind="idle"]` uses `--status-idle`; `standby`/`new` neutral.
- A group with a deadline renders exactly as today.

- [ ] **Step 1: Failing tests.** `test/departures.test.mjs`: `visitStatus(null).flap === "New"`, recent → `"Standby"`, 31 d → `"Idle"`. `test/flows.modal.js`, new block that turns g-alpha into a following collection (`deadline: null, followNavigation: true, lastOpenedAt: Date.now() - 2 * 3600000`, t1 `lastOpenedAt` set), re-renders (board toggle twice, as the empty-rail block does), and asserts:

```js
T("a collection's header shows its last visit", $("m-dep-label").textContent, "Last visited 2 hours ago");
T("its flap stands by", $("m-dep-flap").dataset.kind, "recent");
T("its tiles count hours", $("m-dep-tiles").getAttribute("aria-label"), "Last visited 2 hours ago");
T("progress becomes what kind of collection it is", $("m-progress-text").textContent, "2 tabs · follows navigation");
T("resume names the tab", $("m-continue").textContent.trim(), "Resume Chapter one");
T("open a random one is offered", shown($("m-random")), true);
T("the ticker leaves a visit a visit", (refreshDepartures(), $("m-dep-tiles").dataset.depAs), undefined);
// switch back: give it a deadline, re-render
T("a departure again once it has a deadline", $("m-dep-flap").dataset.kind, "ontime");
T("and drops the visit marks", $("m-dep-flap").dataset.visitAs, undefined);
T("random goes away for a departure", shown($("m-random")), false);
```

Import `refreshDepartures` alongside `paintDeparture` at the top of the flows file. Plus a bookmark variant: `followNavigation: false` → `$("m-continue")` hidden, `$("m-random")` has class `btn-head-primary`. Restore the seed groups at the end of the block.
- [ ] **Step 2: Run, expect FAIL** — node: `flap` undefined; modal harness: the header still says "No deadline".
- [ ] **Step 3: Implement** — departures.js (`flap`, `paintVisit`, cross-clearing, refresh), models/storage/worker (`scrollPct`), modal header branch in `render()` (the block at "Header status"), `#m-random` + handler `openRandom()`, CSS + `--status-idle` token.
- [ ] **Step 4: Run, expect PASS** — node suites all green; modal and popup harness PASS with no failures.
- [ ] **Step 5: Commit** — `feat: collections count since your last visit, with resume and open-a-random-one`

### Task 3: Collection rows — Left off at, status, visit sorts

**Files:**
- Modify: `modal/modal.js` (`renderTabCard`, `renderTabSection` heads, `sortedTabs`), `modal/modal.html` (`#m-sort` options), `modal/modal.css`
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: `leftOffAt`, `collectionStatus` (Task 1); `relativeTime`.
- Produces: `.tab-leftoff[data-source]` span, `.tab-status.is-finished|is-idle|is-active`; sort values `"visited-desc"` ("Last visited") and `"visited-asc"` ("Longest unvisited").

For a collection only (departures unchanged):
- Every density: when `leftOffAt(tab)` is non-null, the meta line starts with `<span class="tab-leftoff" data-source="title|scroll|note">Ch. 1128</span>` (escaped; `title` attribute "Left off at Ch. 1128 — from the page title / from how far you scrolled / from your note").
- Timetable: the fifth cell shows the tab's last visit (`relativeTime(lastOpenedAt)`, or "never") instead of Saved; the status cell shows `collectionStatus(...).label` with class `is-${kind}`; the heads read No. / Tab / Last visit / Status.
- Sorts (any group): "visited-desc" = `lastOpenedAt ?? 0` descending; "visited-asc" ascending (never-opened first). Manual order keeps drag.
- CSS: `.tab-leftoff` mono, `--text-xs`, primary text; `.tab-status.is-idle` uses `--status-idle`, `.is-finished` `--status-ontime`, `.is-active` neutral.

- [ ] **Step 1: Failing tests** — with g-alpha as a following collection whose t1 has `originalTitle: "Chapter 1", title: "Chapter 2"` (t2 keeps its seed note, "a note"):

```js
const leftOf = (id) => document.querySelector(`[data-tab-id="${id}"] .tab-leftoff`);
T("a followed tab says where you left off", leftOf("t1").textContent, "Ch. 2");
T("and that it came from the title", leftOf("t1").dataset.source, "title");
T("a note stands in when nothing was followed", leftOf("t2").dataset.source, "note");
T("collection heads", [...document.querySelectorAll("#m-tabs .tt-head span")].map((s) => s.textContent), ["No.", "Tab", "Last visit", "Status"]);
T("a finished tab says so", document.querySelector('[data-tab-id="t2"] .tab-status').textContent, "Finished");
$("m-sort").value = "visited-asc"; $("m-sort").dispatchEvent(new Event("change")); await wait(200);
T("longest unvisited first", [...document.querySelectorAll("#m-tabs .tab-card")].map((c) => c.dataset.tabId)[0], /* the never-opened one */ "t2");
```

Reset the sort to manual afterwards.
- [ ] **Step 2: Run, expect FAIL** — no `.tab-leftoff`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — modal and popup harness, node suites.
- [ ] **Step 5: Commit** — `feat: collection tabs show where you left off and when you last went`

### Task 4: Rediscover shelf for bookmark collections

**Files:**
- Modify: `modal/modal.html` (`<section id="m-rediscover" hidden>` directly before `#m-tabs`), `modal/modal.js` (`renderRediscover(group)`, called from `render()`), `modal/modal.css`
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: `rediscoverPicks`, `rediscoverLine` (Task 1); `openTab`, `selectTab`.
- Produces: `#m-rediscover` › `.rd-head` ("Rediscover · not opened in 30+ days", `button.rd-shuffle` "Shuffle") › `.rd-cards` › `button.rd-card` (favicon, host, title, `.rd-when`).

Shown only for a bookmark collection (no deadline, not following), in list view, with no filter text, and with at least one pick; hidden otherwise. Picks are drawn once per group open and on Shuffle — not on every re-render (store them in module state keyed by group id; drop picks that are no longer stale or no longer in the group). Clicking a card opens it via `openTab` and selects it; it then leaves the shelf on the next render because it is no longer stale.

- [ ] **Step 1: Failing tests** — g-alpha as a bookmark collection, t1 `addedAt` 40 days ago and never opened, t2 opened yesterday, plus a stale t3 titled `<img src=x onerror="window.__xss=1">`:

```js
T("a bookmark collection offers forgotten tabs", shown($("m-rediscover")), true);
T("only the stale ones", [...document.querySelectorAll(".rd-card")].map((c) => c.dataset.tabId).sort(), ["t1", "t3"]);
T("each says how long it has waited", document.querySelector('.rd-card[data-tab-id="t1"] .rd-when').textContent, "Saved 40d ago · never opened");
T("a page title is text, not markup", [document.querySelector('.rd-card[data-tab-id="t3"] img'), window.__xss], [null, undefined]);
document.querySelector('.rd-card[data-tab-id="t1"]').click(); await wait(400);
T("opening one takes it off the shelf", !!document.querySelector('.rd-card[data-tab-id="t1"]'), false);
// following collection / departure
T("a following collection has no shelf", shown($("m-rediscover")), false);
```

Close the tabs the clicks opened (as the popup flows' `closeOpened()` does) and restore the seed.
- [ ] **Step 2: Run, expect FAIL** — `#m-rediscover` missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — both harness surfaces, node suites.
- [ ] **Step 5: Commit** — `feat: rediscover bookmarks you have not opened in a month`

### Task 5: Rail and popup — visits that tick, random from the popup

**Files:**
- Modify: `modal/modal.js` (`sidebarItem`: collections lead with `.side-due` painted by `paintVisit(…, "short")`), `popup/popup.js` (`renderBoardRow`: collection clock via `paintVisit`; `renderRowBody`: collections get *Resume* (following, if `resumeTab`) in place of *Continue*, and a `Random` button `.row-random` before *Open all*), `popup/popup.css`
- Test: `test/flows.modal.js`, `test/flows.popup.js`

**Interfaces:**
- Consumes: `paintVisit` (Task 2), `resumeTab`, `pickRandom` (Task 1); popup's existing `openSwitcherTab(group, tab)`.
- Produces: nothing new for later tasks.

- [ ] **Step 1: Failing tests**:

```js
// modal
T("collections in the rail show their last visit", railCollection.querySelector(".side-due").dataset.visitAs, "short");
// popup — g-beta (following collection, seeded with one tab for this block)
T("a collection row's clock ticks as a visit", rowOf("g-beta").querySelector(".dep-row-clock").dataset.visitAs, "short");
T("an unfolded collection offers a random one", !!rowOf("g-beta").querySelector(".row-random"), true);
T("and resumes rather than continues", rowBtnLabels("g-beta")[0], "Resume");
```

(`rowBtnLabels(id)` = the unfolded `.dep-row-bar` buttons' text.) Close opened mock tabs after any click.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — both surfaces, node suites.
- [ ] **Step 5: Commit** — `feat: collection visits tick in the rail and popup, with a random pick`

### Task 6: Record it

- [ ] `docs/PLAN.md`: a *Collections* paragraph under the departures section (last-visit board, Left off at sources and order, Resume / Open a random one, Rediscover rule: undone, 30+ days since last open or save, three at a time); SavedTab gains `scrollPct`.
- [ ] `docs/ARCHITECTURE.md`: `lib/collections.js` in the module map; `SCROLL_POSITION` carries `pct`.
- [ ] `docs/CHANGELOG.md` **Added**: collections.
- [ ] Spec: mark item 3 built.
- [ ] Full run: node suites, both harness surfaces.
- [ ] **Commit** — `docs: record collections`
