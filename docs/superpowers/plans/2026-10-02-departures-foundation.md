# Departures Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Re-skin Tabbit in the Departures direction and make every group's deadline status (delayed / boarding / on time / departed / none) visible on the group page, rail, board and popup from one shared module.

**Architecture:** A new pure module, `lib/departures.js`, computes a group's departure status and the strings for it; a small DOM half of the same module paints those onto elements and re-ticks them. `config/tokens.css` carries the new palette, the Doto display face, a type scale, and the shared `.dep-*` components; surfaces only place them. No storage or model changes.

**Tech Stack:** Plain ES modules, Chrome MV3, CSS custom properties. Tests: `node test/*.test.mjs` for pure logic; `test/harness.html?surface=…&run=1` (served by the `tabbit-harness` launch config on port 8777) for real-page flows.

**Spec:** `docs/superpowers/specs/2026-10-02-departures-design.md`

## Global Constraints

- No network at runtime: every font is self-hosted under `assets/fonts/` and declared in `tokens.css`.
- All colours, fonts, radii and font sizes come from `config/tokens.css` (CSS) or `config/constants.js` (JS); group colours are defined in both and kept in sync.
- Markup text is sentence case; uppercase only via CSS `text-transform` on flaps and board labels.
- Text the user reads ≥ 4.5:1 against its surface; decoration ≥ 3:1; nothing below 10px.
- JSDoc on every function (description, `@param`s, `@returns`); each `lib/` file opens with an `@file`/`@module` header.
- Commit messages: `feat:` / `fix:` / `style:` / `refactor:` / `docs:` / `chore:` prefixes; PLAN.md updated in the same commit as the decision it records.
- Both node test files and both harness surfaces pass at the end of every task.

## Review Focus

1. **A finished group whose deadline has passed** — it should read *Departed*, not *Delayed*. (Task 1 unit test; Task 4 browser test after the tick-all step.)
2. **A deadline passing while the page is open** — the flap should flip from Boarding to Delayed within about a second, without a reload. (Task 4 browser test with a 900 ms deadline.)
3. **Very long overdue or very far-off deadlines** (400 days) — clocks stay short (`+400D`, `400D`), never `NaN` or a wrapped tile row. (Task 1 unit tests.)
4. **A group with a deadline but no tabs** — not *Departed* (nothing was done); it shows its real countdown. (Task 1 unit test.)
5. **A rail where no group has a deadline** — no empty "Departures" heading. (Task 5 browser test.)

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `lib/departures.js` | Create | Departure status + strings (pure), and painting/re-ticking them onto elements (DOM) |
| `test/departures.test.mjs` | Create | Unit tests for the pure half |
| `assets/fonts/doto-latin.woff2` | Create | Self-hosted Doto (OFL) |
| `config/tokens.css` | Modify | Palette, status tokens, display font, radii, type scale, `.dep-*` components |
| `config/constants.js` | Modify | Group colour hexes, `ACCENT` |
| `modal/modal.css`, `popup/popup.css`, `options/options.css` | Modify | Type-scale tokens; departure placement; options card gap |
| `modal/modal.html` | Modify | Header departure block; rail section heads move into JS |
| `modal/modal.js` | Modify | Header, rail, board use `lib/departures.js`; ticker; drop `timeLeft` |
| `popup/popup.js` | Modify | Cards + switcher use `lib/departures.js`; drop `formatDeadline` |
| `test/flows.modal.js`, `test/flows.popup.js` | Modify | Browser assertions for each surface |
| `docs/PLAN.md`, `docs/CONVENTIONS.md`, `docs/CHANGELOG.md` | Modify | Record the new design system and conventions |

---

### Task 0: Baseline and branch

- [ ] **Step 1:** Ask the user whether the uncommitted zip-merge work on `main` should be committed first. If yes: `git add -A && git commit -m "feat: delete key, drag-to-trash, tab stepping (merged changes)"`.
- [ ] **Step 2:** `git switch -c departures-foundation`
- [ ] **Step 3:** Run the baseline: `node test/concurrent-writes.test.mjs && node test/recurrence.test.mjs` (expect `11 passed`, `22 passed`), then open `http://localhost:8777/test/harness.html?surface=modal&run=1` and `?surface=popup&run=1` (expect `PASS 52 · modal`, `PASS 46 · popup`).

---

### Task 1: Departure status (pure)

**Files:**
- Create: `lib/departures.js`
- Test: `test/departures.test.mjs`

**Interfaces:**
- Produces: `departureStatus({deadline, allDone}, now) → Departure`, `groupDeparture(group, now) → Departure`, `isAllDone(group) → boolean`, `FLAP_LABELS`, `BOARDING_WINDOW_MS`. `Departure = {kind: "delayed"|"boarding"|"ontime"|"departed"|"none", flap, clock, short, spoken}` (all strings).

- [ ] **Step 1: Write the failing test** — `test/departures.test.mjs`:

```js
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
check("no deadline", pick(departureStatus({ deadline: null }, NOW)), ["none", "No deadline", "--:--", "—"]);
check("no deadline ignores allDone", departureStatus({ deadline: null, allDone: true }, NOW).kind, "none");

// --- departed ----------------------------------------------------------------
check("all done before the deadline departs", pick(at(5 * H, true)), ["departed", "Departed", "DONE", "done"]);
check("all done after the deadline still departs, not delayed", at(-3 * D, true).kind, "departed");

// --- delayed -----------------------------------------------------------------
check("deadline exactly now is delayed", pick(at(0)), ["delayed", "Delayed", "+00:00", "+0m"]);
check("30s over", pick(at(-30 * 1000)), ["delayed", "Delayed", "+00:00", "+0m"]);
check("15m over", at(-15 * M).short, "+15m");
check("2h15m over", pick(at(-(2 * H + 15 * M))), ["delayed", "Delayed", "+02:15", "+2h"]);
check("26h over", pick(at(-26 * H)), ["delayed", "Delayed", "+1D 02H", "+1d"]);
check("12 days over drops the hours", pick(at(-12 * D - 5 * H)), ["delayed", "Delayed", "+12D", "+12d"]);
check("400 days over stays short", at(-400 * D).clock, "+400D");
check("spoken overdue", at(-26 * H).spoken, "Overdue by 1 day 2 hours");

// --- boarding ----------------------------------------------------------------
check("17h58m left boards", pick(at(17 * H + 58 * M)), ["boarding", "Boarding", "17:58", "17:58"]);
check("59s left", pick(at(59 * 1000)), ["boarding", "Boarding", "00:00", "00:00"]);
check("spoken boarding", at(17 * H + 58 * M).spoken, "Departs in 17 hours 58 minutes");
check("spoken under a minute", at(59 * 1000).spoken, "Departs in less than a minute");

// --- on time -----------------------------------------------------------------
check("exactly a day left is on time", pick(at(D)), ["ontime", "On time", "1D 00H", "1d"]);
check("3d23h", pick(at(3 * D + 23 * H + 30 * M)), ["ontime", "On time", "3D 23H", "3d"]);
check("10 days drops the hours", at(10 * D + 3 * H).clock, "10D");
check("400 days left", at(400 * D).clock, "400D");
check("spoken whole days", at(2 * D).spoken, "Departs in 2 days");

// --- from a group --------------------------------------------------------------
const tabs = (n, done) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, done: i < done }));
check("isAllDone needs at least one tab", isAllDone({ tabs: [] }), false);
check("isAllDone when every tab is done", isAllDone({ tabs: tabs(3, 3) }), true);
check("isAllDone false with one left", isAllDone({ tabs: tabs(3, 2) }), false);
check("empty group with a deadline is not departed",
  groupDeparture({ deadline: NOW + 2 * H, tabs: [] }, NOW).kind, "boarding");
check("finished group with a deadline departs",
  groupDeparture({ deadline: NOW - 2 * H, tabs: tabs(2, 2) }, NOW).kind, "departed");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node test/departures.test.mjs`
Expected: FAIL — `Cannot find module '…/lib/departures.js'`.

- [ ] **Step 3: Write the implementation** — `lib/departures.js`:

```js
/**
 * @file Departure-board status for a group: delayed (overdue), boarding (due
 * within a day), on time, departed (every tab done) or no deadline at all —
 * plus the strings each surface shows for it. One source, so the popup, the
 * rail, the board and the header can never disagree about how late something
 * is. The pure half is below; the DOM half (painting and re-ticking) follows.
 * @module lib/departures
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Inside this window a group is boarding rather than on time. */
export const BOARDING_WINDOW_MS = DAY;

/**
 * Flap labels, sentence case. CSS uppercases them on screen; screen readers
 * get the word, not a run of capitals spelled out letter by letter.
 * @readonly
 * @type {Object<string, string>}
 */
export const FLAP_LABELS = {
  delayed: "Delayed",
  boarding: "Boarding",
  ontime: "On time",
  departed: "Departed",
  none: "No deadline",
};

/**
 * A group's departure status and every string a surface needs for it.
 * @typedef {Object} Departure
 * @property {"delayed"|"boarding"|"ontime"|"departed"|"none"} kind Status.
 * @property {string} flap   Status label, sentence case.
 * @property {string} clock  Board text for tiles: "17:58", "3D 23H", "+1D 02H".
 * @property {string} short  Compact text for lists: "17:58", "3d", "+1d".
 * @property {string} spoken A sentence for assistive tech and tooltips.
 */

/**
 * Zero-pad to two digits.
 * @param {number} n A non-negative integer.
 * @returns {string} The padded number.
 */
function pad(n) {
  return String(n).padStart(2, "0");
}

/**
 * A count with its unit, pluralised.
 * @param {number} n The count.
 * @param {string} unit The singular unit.
 * @returns {string} e.g. "1 day", "3 hours".
 */
function plural(n, unit) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * A duration in words: days and hours past a day, else hours and minutes.
 * @param {number} ms A non-negative duration.
 * @returns {string} e.g. "1 day 2 hours", "17 hours 58 minutes".
 */
function spanWords(ms) {
  const mins = Math.floor(ms / MINUTE);
  if (mins < 1) return "less than a minute";
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) {
    return hours % 24 ? `${plural(days, "day")} ${plural(hours % 24, "hour")}` : plural(days, "day");
  }
  if (hours >= 1) {
    return mins % 60 ? `${plural(hours, "hour")} ${plural(mins % 60, "minute")}` : plural(hours, "hour");
  }
  return plural(mins, "minute");
}

/**
 * Board and compact text for a span of a day or more. Past ten days the hours
 * stop mattering, and dropping them keeps a far-off clock from outgrowing its
 * column.
 * @param {number} ms A duration of at least one day.
 * @returns {{clock: string, short: string}} e.g. {clock: "3D 23H", short: "3d"}.
 */
function dayClock(ms) {
  const days = Math.floor(ms / DAY);
  const hours = Math.floor(ms / HOUR) % 24;
  return { clock: days >= 10 ? `${days}D` : `${days}D ${pad(hours)}H`, short: `${days}d` };
}

/**
 * Assemble a Departure.
 * @param {Departure["kind"]} kind The status.
 * @param {string} clock Board text.
 * @param {string} short Compact text.
 * @param {string} spoken Sentence for assistive tech.
 * @returns {Departure} The departure.
 */
function make(kind, clock, short, spoken) {
  return { kind, flap: FLAP_LABELS[kind], clock, short, spoken };
}

/**
 * The departure status for a deadline.
 * @param {{deadline: number|null, allDone?: boolean}} source The deadline
 *   (epoch ms or null) and whether every tab is done.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Departure} The status and its strings.
 */
export function departureStatus({ deadline, allDone = false }, now = Date.now()) {
  if (deadline == null) return make("none", "--:--", "—", "No deadline");
  // Finished work has left, however late it left — calling it delayed would
  // nag about something there is nothing left to do for.
  if (allDone) return make("departed", "DONE", "done", "Every tab is done");

  const remaining = deadline - now;
  if (remaining <= 0) {
    const over = -remaining;
    const spoken = `Overdue by ${spanWords(over)}`;
    if (over >= DAY) {
      const { clock, short } = dayClock(over);
      return make("delayed", `+${clock}`, `+${short}`, spoken);
    }
    const mins = Math.floor(over / MINUTE);
    const hours = Math.floor(mins / 60);
    return make("delayed", `+${pad(hours)}:${pad(mins % 60)}`, hours >= 1 ? `+${hours}h` : `+${mins}m`, spoken);
  }

  const spoken = `Departs in ${spanWords(remaining)}`;
  if (remaining < BOARDING_WINDOW_MS) {
    const mins = Math.floor(remaining / MINUTE);
    const clock = `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
    return make("boarding", clock, clock, spoken);
  }
  const { clock, short } = dayClock(remaining);
  return make("ontime", clock, short, spoken);
}

/**
 * Whether a group has tabs and every one of them is done. An empty group has
 * done nothing, so it is not "all done".
 * @param {import("./models.js").TabGroup} group The group.
 * @returns {boolean} True when there is at least one tab and none is undone.
 */
export function isAllDone(group) {
  return group.tabs.length > 0 && group.tabs.every((t) => t.done);
}

/**
 * The departure status for a group.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Departure} The status and its strings.
 */
export function groupDeparture(group, now = Date.now()) {
  return departureStatus({ deadline: group.deadline ?? null, allDone: isAllDone(group) }, now);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node test/departures.test.mjs`
Expected: `26 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add lib/departures.js test/departures.test.mjs
git commit -m "feat: departure status for groups"
```

---

### Task 2: Departures palette, display face, and shared components

**Files:**
- Create: `assets/fonts/doto-latin.woff2`
- Modify: `config/tokens.css` (`:root` block, scrollbar hover, new component section)
- Modify: `config/constants.js` (`GROUP_COLORS`, `ACCENT`)
- Modify: `modal/modal.js:3782` (favicon fallback), `options/options.css` (card gap)

**Interfaces:**
- Produces CSS tokens: `--status-delayed`, `--status-delayed-fill`, `--on-status`, `--status-boarding`, `--status-ontime`, `--status-ontime-line`, `--font-display`, `--text-2xs … --text-2xl`; components `.dep`, `.dep-short`, `.dep-flap`, `.dep-tiles`, `.dep-tile`, `.dep-sep`, `.dep-gap`, all keyed off `data-kind`.

- [ ] **Step 1: Get Doto.** *Downloading needs the user's go-ahead — ask first, naming the file, source and size.* Fetch the CSS with a Chrome user agent to find the latin woff2 URL, then save it:

```bash
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"
URL=$(curl -s -A "$UA" "https://fonts.googleapis.com/css2?family=Doto:wght@400..900&display=swap" \
  | awk '/\/\* latin \*\//{f=1} f && /src:/{match($0,/https:[^)]+/); print substr($0,RSTART,RLENGTH); exit}')
echo "$URL"
curl -s -o assets/fonts/doto-latin.woff2 "$URL"
head -c 4 assets/fonts/doto-latin.woff2; echo; wc -c assets/fonts/doto-latin.woff2
```
Expected: `assets/fonts/doto-latin.woff2` exists, a few tens of KB, starts with the bytes `wOF2`.

- [ ] **Step 2: Declare it** — in `config/tokens.css`, after the last Geist Mono `@font-face`:

```css
/* Doto: the dot-matrix display face. Countdowns and status flaps only — it is
   a board, not body text, and stops being legible below ~13px. */
@font-face {
  font-family: 'Doto';
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url('../assets/fonts/doto-latin.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+2014, U+2212;
}
```

- [ ] **Step 3: Replace the palette** — in `:root`, replace the Surfaces, Borders, Text, Accent, Semantic status, Tab group colors, Typography and Radii groups with:

```css
  /* --- Surfaces (warm black, layered) --- */
  --bg-base:     #0B0A08;   /* app background */
  --bg-surface:  #15130F;   /* raised sections */
  --bg-card:     #1C1915;   /* cards, inputs, tiles */
  --bg-hover:    #26221C;   /* hover state */

  /* --- Borders (hairline) --- */
  --border:        #2A261F;
  --border-strong: #3A342A;

  /* --- Text ---
     Contrast against --bg-base / --bg-card:
       primary   15.6 / 13.9   secondary  7.4 / 6.6
       tertiary   5.3 /  4.7   faint      3.6 / 3.3  (decoration only) */
  --text-primary:   #EDE6D6;
  --text-secondary: #A69E8C;
  --text-tertiary:  #8C8472;
  --text-faint:     #6E6758;

  /* --- Accent (amber) --- actions and "boarding", nothing else */
  --accent:      #FFB000;
  --accent-dim:  #E09A00;
  --accent-soft: #FFB00033;
  --on-accent:   #1A1200;   /* dark: white on amber fails contrast */
  --accent-text: #FFC24D;   /* amber words on dark surfaces, 10.9:1 on a card */

  /* --- Semantic status --- */
  --success: #9DBF8A;
  --warning: #F0A05E;
  --danger:  #FF6A4D;

  /* --- Departure status (see lib/departures.js) --- */
  --status-delayed:      #FF6A4D;   /* text, 6.2:1 on a card */
  --status-delayed-fill: #FF5A3C;   /* flap fill */
  --on-status:           #1A0600;   /* words on that fill */
  --status-boarding:     var(--accent);
  --status-ontime:       #9DBF8A;   /* 8.6:1 on a card */
  --status-ontime-line:  #3A4A33;   /* the on-time flap's outline */

  /* --- Tab group colors (keep in sync with GROUP_COLORS in constants.js) ---
     "yellow" renders cyan: amber is the accent now, and a yellow label beside
     an amber "boarding" flap reads as the same thing. The key stays, so saved
     groups keep their colour without a migration. */
  --group-blue:   #5B9BFF;
  --group-red:    #E5484D;
  --group-yellow: #2FC1D3;
  --group-green:  #59C96B;
  --group-pink:   #F06BA8;
  --group-purple: #A78BFA;

  /* --- Typography --- */
  --font-ui:      'Geist', system-ui, -apple-system, sans-serif;
  --font-mono:    'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  --font-display: 'Doto', var(--font-mono);

  /* Type scale. Every font-size in the app is one of these. */
  --text-2xs: 10px;
  --text-xs:  11px;
  --text-sm:  12px;
  --text-md:  13px;
  --text-base: 14px;
  --text-lg:  16px;
  --text-xl:  20px;
  --text-2xl: 26px;

  /* --- Radii (tight, board-like) --- */
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 10px;
```

Also replace `::-webkit-scrollbar-thumb:hover { background: #3A3A42; }` with `::-webkit-scrollbar-thumb:hover { background: var(--border-strong); }`.

- [ ] **Step 4: Add the shared departure components** — append to `config/tokens.css`:

```css
/* ============================================================
   Departure board — painted by lib/departures.js (paintDeparture).
   Every painted element carries .dep and data-kind; the kind sets
   --dep-color, and the flap its fill.
     .dep-short  compact mono countdown ("17:58", "3d", "+1d")
     .dep-flap   status label, uppercased here, sentence case in markup
     .dep-tiles  split-flap tiles; size it with font-size on the element
   ============================================================ */
.dep { --dep-color: var(--text-tertiary); }
.dep[data-kind="delayed"]  { --dep-color: var(--status-delayed); }
.dep[data-kind="boarding"] { --dep-color: var(--status-boarding); }
.dep[data-kind="ontime"]   { --dep-color: var(--text-primary); }
.dep[data-kind="departed"] { --dep-color: var(--status-ontime); }

.dep-short {
  font-family: var(--font-mono); font-weight: 500;
  font-variant-numeric: tabular-nums; white-space: nowrap;
  color: var(--dep-color);
}

.dep-flap {
  display: inline-flex; align-items: center; flex: none;
  font-family: var(--font-display); font-weight: 900; font-size: var(--text-md);
  letter-spacing: 0.06em; text-transform: uppercase; line-height: 1;
  padding: 4px 7px 3px; border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong); background: transparent;
  color: var(--text-secondary); white-space: nowrap;
}
.dep-flap[data-kind="delayed"]  { background: var(--status-delayed-fill); border-color: var(--status-delayed-fill); color: var(--on-status); }
.dep-flap[data-kind="boarding"] { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.dep-flap[data-kind="ontime"]   { color: var(--status-ontime); border-color: var(--status-ontime-line); }
.dep-flap[data-kind="departed"] { color: var(--status-ontime); }

.dep-tiles {
  display: inline-flex; align-items: center; gap: 0.12em;
  font-family: var(--font-display); font-weight: 900; line-height: 1;
  color: var(--dep-color);
}
.dep-tiles[data-kind="none"] { --dep-color: var(--text-faint); }
.dep-tile {
  position: relative; display: inline-grid; place-items: center;
  width: 0.92em; height: 1.3em;
  background: var(--bg-card); border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
/* The hinge: one dark line across the middle is what makes a tile a flap. */
.dep-tile::after {
  content: ""; position: absolute; left: 0; right: 0; top: 50%;
  height: 1px; background: var(--bg-base);
}
.dep-sep { width: 0.32em; text-align: center; color: var(--text-faint); }
.dep-gap { width: 0.3em; }
```

- [ ] **Step 5: Sync JS colours** — in `config/constants.js` set `GROUP_COLORS` hexes to blue `#5B9BFF`, red `#E5484D`, yellow `#2FC1D3`, green `#59C96B`, pink `#F06BA8`, purple `#A78BFA` (add the same "yellow renders cyan" comment), and replace the `ACCENT` block with:

```js
/**
 * The UI accent (amber). Reserved for actions and the "boarding" status, so it
 * is deliberately not offered as a group color.
 * @readonly
 * @type {string}
 */
export const ACCENT = "#FFB000";
```

In `modal/modal.js`, add `ACCENT` to the `../config/constants.js` import and change `setFavicon`'s fallback from `?? "#6366F1"` to `?? ACCENT`. Then confirm nothing else hard-codes the old indigo:

Run: `grep -rn "6366F1\|4F52D6\|8B8DF7" --include=*.js --include=*.css --include=*.html . | grep -v docs/`
Expected: no output.

- [ ] **Step 6: Fix the options card gap** — in `options/options.css`, after the `.opt-card` rule:

```css
/* Cards are siblings in a column; without this they sit edge to edge. */
.opt-card + .opt-card { margin-top: var(--space-4); }
```

- [ ] **Step 7: Verify** — run `node test/departures.test.mjs`, both other node tests, and both harness surfaces with `&run=1`. Expected: all pass (no test reads palette values). Screenshot the modal and popup harness pages to confirm the warm palette and amber accent; on `options/options.html` check the cards no longer touch: `[...document.querySelectorAll('.opt-card')].map(e => e.getBoundingClientRect().top)` differs by more than the first card's height.

- [ ] **Step 8: Commit**

```bash
git add assets/fonts/doto-latin.woff2 config/tokens.css config/constants.js modal/modal.js options/options.css
git commit -m "style: departures palette, Doto display face, shared departure components"
```

---

### Task 3: Type scale

**Files:**
- Modify: `modal/modal.css`, `popup/popup.css`, `options/options.css`

- [ ] **Step 1: Find anything the substitution can't see** (font shorthands with sizes):

Run: `grep -n "font:\s*[^;]*[0-9]px" modal/modal.css popup/popup.css options/options.css`
Expected: no output. If any appear, convert them to `font-size:` + `font-family:` by hand first.

- [ ] **Step 2: Map every size onto the scale:**

```bash
perl -pi -e 's/font-size:\s*10px/font-size: var(--text-2xs)/g; s/font-size:\s*10\.5px/font-size: var(--text-xs)/g; s/font-size:\s*11px/font-size: var(--text-xs)/g; s/font-size:\s*11\.5px/font-size: var(--text-sm)/g; s/font-size:\s*12px/font-size: var(--text-sm)/g; s/font-size:\s*12\.5px/font-size: var(--text-md)/g; s/font-size:\s*13px/font-size: var(--text-md)/g; s/font-size:\s*14px/font-size: var(--text-base)/g; s/font-size:\s*15px/font-size: var(--text-lg)/g; s/font-size:\s*17px/font-size: var(--text-lg)/g; s/font-size:\s*20px/font-size: var(--text-xl)/g; s/font-size:\s*26px/font-size: var(--text-2xl)/g' modal/modal.css popup/popup.css options/options.css
```

- [ ] **Step 3: Verify nothing was missed**

Run: `grep -n "font-size:\s*[0-9]" modal/modal.css popup/popup.css options/options.css`
Expected: no output.

- [ ] **Step 4: Verify behaviour** — both harness surfaces with `&run=1` pass; screenshot the group page and popup and compare against Task 2's screenshots (sizes move by at most 1px).

- [ ] **Step 5: Commit**

```bash
git add modal/modal.css popup/popup.css options/options.css
git commit -m "style: every font size comes from the type scale"
```

---

### Task 4: Painting departures, and the group page header

**Files:**
- Modify: `lib/departures.js` (append the DOM half)
- Modify: `modal/modal.html:102-108` (the "Time left" bar block)
- Modify: `modal/modal.js` (imports, `init`, `render`, remove `paintTimeLeft` and `timeLeft`)
- Modify: `modal/modal.css` (`.bars`, departure block; remove `.m-bar-time` rules)
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: `groupDeparture`, `departureStatus`, `isAllDone` (Task 1); `.dep-*` CSS (Task 2).
- Produces: `paintDeparture(el, group, as, now?)` with `as` one of `"short" | "flap" | "tiles"`; `refreshDepartures(root?, now?)`. Painted elements carry `data-kind`, `data-dep-as`, `data-dep-deadline`, `data-dep-all-done`.

- [ ] **Step 1: Write the failing browser tests** — in `test/flows.modal.js`, add `import { paintDeparture } from "../lib/departures.js";` at the top, then after the `progress counts the done tab` assertion:

```js
  // --- departure header ------------------------------------------------------
  T("the header flap says the group is on time", $("m-dep-flap").textContent, "On time");
  T("and is keyed for styling", $("m-dep-flap").dataset.kind, "ontime");
  T("the tiles count down in days and hours",
    [...$("m-dep-tiles").querySelectorAll(".dep-tile")].map((t) => t.textContent).join(""), "3D23H");
  T("the tiles are spoken as a sentence",
    $("m-dep-tiles").getAttribute("aria-label").startsWith("Departs in 3 days 23 hours"), true);

  // A deadline passing while you watch flips the status without a reload.
  const live = document.createElement("span");
  document.body.appendChild(live);
  paintDeparture(live, { deadline: Date.now() + 900, tabs: [] }, "flap");
  T("a near deadline is boarding", live.dataset.kind, "boarding");
  await wait(1600);
  T("and is delayed once it passes, by the ticker alone", live.dataset.kind, "delayed");
  live.remove();
```

And after the `progress follows` (`"2 / 2 done"`) assertion:

```js
  T("finishing every tab departs the group", $("m-dep-flap").textContent, "Departed");
```

- [ ] **Step 2: Run them to verify they fail**

Open `http://localhost:8777/test/harness.html?surface=modal&run=1`. Expected: FAIL — the import throws (`paintDeparture` is not exported), so the page reports an error and no `PASS` title.

- [ ] **Step 3: Append the DOM half** — to `lib/departures.js`:

```js
// --- Painting ---------------------------------------------------------------

/**
 * Fill an element with split-flap tiles for a clock string: one tile per
 * character, a narrow separator for ":", a gap for " ".
 * @param {HTMLElement} el The container.
 * @param {string} clock Board text, e.g. "17:58".
 * @returns {void}
 */
function fillTiles(el, clock) {
  el.replaceChildren(...[...clock].map((ch) => {
    const span = document.createElement("span");
    if (ch === ":") { span.className = "dep-sep"; span.textContent = ":"; }
    else if (ch === " ") span.className = "dep-gap";
    else { span.className = "dep-tile"; span.textContent = ch; }
    return span;
  }));
}

/**
 * Paint a departure onto an element from its deadline and done-ness, and
 * remember both on the element so refreshDepartures can repaint it without the
 * group. Skips the DOM write when nothing visible changed, so a once-a-second
 * ticker does not rebuild tiles that read the same.
 * @param {HTMLElement} el The element to paint.
 * @param {{deadline: number|null, allDone: boolean}} source What to measure.
 * @param {"short"|"flap"|"tiles"} as Which rendering.
 * @param {number} now Epoch ms to measure from.
 * @returns {void}
 */
function paint(el, source, as, now) {
  const dep = departureStatus(source, now);
  const text = as === "flap" ? dep.flap : as === "tiles" ? dep.clock : dep.short;
  el.classList.add("dep", `dep-${as}`);
  el.dataset.depAs = as;
  el.dataset.depDeadline = source.deadline == null ? "" : String(source.deadline);
  el.dataset.depAllDone = source.allDone ? "1" : "0";
  el.title = dep.spoken;
  if (el.dataset.kind === dep.kind && el.dataset.depText === text) return;
  el.dataset.kind = dep.kind;
  el.dataset.depText = text;
  if (as === "tiles") {
    fillTiles(el, text);
    // A row of single letters is noise to a screen reader; the sentence isn't.
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", dep.spoken);
  } else {
    el.textContent = text;
  }
}

/**
 * Paint a group's departure onto an element.
 * @param {HTMLElement} el The element to paint.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {"short"|"flap"|"tiles"} as Which rendering.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {void}
 */
export function paintDeparture(el, group, as, now = Date.now()) {
  paint(el, { deadline: group.deadline ?? null, allDone: isAllDone(group) }, as, now);
}

/**
 * Repaint every departure under a root from what was remembered on it. Run on
 * a timer, this is what flips Boarding to Delayed while a page sits open.
 * @param {ParentNode} [root] Where to look.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {void}
 */
export function refreshDepartures(root = document, now = Date.now()) {
  root.querySelectorAll("[data-dep-as]").forEach((el) => {
    const d = el.dataset.depDeadline;
    paint(el, { deadline: d === "" ? null : Number(d), allDone: el.dataset.depAllDone === "1" },
      el.dataset.depAs, now);
  });
}
```

- [ ] **Step 4: Replace the header's time bar** — in `modal/modal.html`, replace the second `.bar-block` (the one holding `m-time-label`, `m-time-text`, `m-time-fill`) with:

```html
          <div class="dep-block">
            <div class="bar-head">
              <span class="bar-label">Departs</span>
              <span id="m-dep-flap"></span>
            </div>
            <div id="m-dep-tiles"></div>
          </div>
```

In `modal/modal.css`, replace the `.bars` rule and delete the three `.m-bar-time` rules:

```css
.bars { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--space-5); flex: 0 1 420px; }
.dep-block { display: flex; flex-direction: column; gap: 6px; }
#m-dep-tiles { font-size: var(--text-xl); }
```

- [ ] **Step 5: Wire it in `modal/modal.js`**
  - Add `import { paintDeparture, refreshDepartures } from "../lib/departures.js";`
  - In `init`, replace the ticker line with:
    ```js
      // Re-tick every countdown on the page — header, rail, board — once a second.
      setInterval(() => refreshDepartures(), 1000);
    ```
  - In `render`, replace `paintTimeLeft(group);` (keep `tickGroup = group;`, other code reads it) with:
    ```js
      paintDeparture(document.getElementById("m-dep-flap"), group, "flap");
      paintDeparture(document.getElementById("m-dep-tiles"), group, "tiles");
    ```
  - Delete the `paintTimeLeft` and `timeLeft` functions and their JSDoc.

Run: `grep -n "timeLeft\|paintTimeLeft\|m-time-" modal/modal.js modal/modal.html modal/modal.css`
Expected: no output.

- [ ] **Step 6: Run the tests to verify they pass** — `?surface=modal&run=1` → `PASS 59 · modal` (52 + 7 new); `?surface=popup&run=1` still passes; `node test/departures.test.mjs` passes. Screenshot the header.

- [ ] **Step 7: Commit**

```bash
git add lib/departures.js modal/modal.html modal/modal.js modal/modal.css test/flows.modal.js
git commit -m "feat: departure flap and countdown tiles in the group header"
```

---

### Task 5: The rail — departures and collections

**Files:**
- Modify: `modal/modal.html:43-45` (remove the static "Groups" head)
- Modify: `modal/modal.js` (`renderSidebar`, `sidebarItem`)
- Modify: `modal/modal.css` (`.side-head` reuse, `.side-due`)
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: `paintDeparture` (Task 4).
- Produces: `sidebarItem(g, { archived = false, due = false } = {})`; rail section heads are `.side-head > .side-title` elements built in JS.

- [ ] **Step 1: Write the failing browser tests** — in `test/flows.modal.js`, replace the `every group is listed in the rail` assertion with:

```js
  const railHeads = () => [...document.querySelectorAll("#m-side-list .side-title")].map((h) => h.textContent);
  T("every group is listed in the rail", document.querySelectorAll("#m-side-list .side-item").length, 2);
  T("the rail splits departures from collections", railHeads(), ["Departures", "Collections"]);
  const firstDue = document.querySelector("#m-side-list .side-item .side-due");
  T("a departure shows its countdown", firstDue?.textContent, "3d");
  T("keyed by status", firstDue?.dataset.kind, "ontime");
  T("a collection shows none",
    document.querySelectorAll("#m-side-list .side-item .side-due").length, 1);
```

At the end of the run, before `return`, add the empty-section check:

```js
  // --- a rail with nothing due has no empty Departures heading ----------------
  const all = (await chrome.storage.local.get("groups")).groups;
  await chrome.storage.local.set({ groups: all.map((g) => ({ ...g, deadline: null })) });
  $("m-board-toggle").click(); await wait(400);
  $("m-board-toggle").click(); await wait(400);
  T("with no deadlines anywhere, only Collections is headed", railHeads(), ["Collections"]);
  await chrome.storage.local.set({ groups: all });
```

- [ ] **Step 2: Run to verify they fail** — `?surface=modal&run=1`: FAIL on `the rail splits departures from collections` (got `[]`).

- [ ] **Step 3: Implement**
  - In `modal/modal.html`, delete the `<div class="side-head"><span class="side-title">Groups</span></div>` block.
  - In `modal/modal.js`, add a helper above `renderSidebar`:
    ```js
    /**
     * A section heading in the rail.
     * @param {string} label Sentence-case heading.
     * @returns {HTMLElement} The heading row.
     */
    function sideSection(label) {
      const head = document.createElement("div");
      head.className = "side-head";
      head.innerHTML = `<span class="side-title">${escapeHtml(label)}</span>`;
      return head;
    }
    ```
  - In `renderSidebar`, replace `const active = sort(groups.filter((g) => !g.archived));` and the line `active.forEach((g) => list.appendChild(sidebarItem(g)));` so the body reads:
    ```js
      const active = groups.filter((g) => !g.archived);
      // Departures run soonest first — overdue ones are earliest, so they lead.
      // Pinning doesn't outrank a deadline; it still orders the collections.
      const departures = active.filter((g) => g.deadline != null).sort((a, b) => a.deadline - b.deadline);
      const collections = sort(active.filter((g) => g.deadline == null));
    ```
    keep the empty-state check (`active.length === 0 && archived.length === 0`), then:
    ```js
      if (departures.length) {
        list.appendChild(sideSection("Departures"));
        departures.forEach((g) => list.appendChild(sidebarItem(g, { due: true })));
      }
      if (collections.length) {
        list.appendChild(sideSection("Collections"));
        collections.forEach((g) => list.appendChild(sidebarItem(g)));
      }
    ```
  - Change the archived call to `sidebarItem(g, { archived: true })`.
  - Change `sidebarItem`'s signature and JSDoc to `@param {{archived?: boolean, due?: boolean}} [opts]` / `function sidebarItem(g, { archived = false, due = false } = {})`, and before building `dot`:
    ```js
      const dueEl = document.createElement("span");
      dueEl.className = "side-due";
      if (due) paintDeparture(dueEl, g, "short");
    ```
    then lead both `btn.append(...)` calls with it. Add `const lead = due ? [dueEl] : [];` before the `if (onBoard)`, and change only the two append lines:
    ```js
        btn.append(...lead, dot, name, pip, count);   // was: btn.append(dot, name, pip, count);
    ```
    ```js
        btn.append(...lead, dot, name, count);        // was: btn.append(dot, name, count);
    ```
  - In `modal/modal.css`, after `.side-dot`:
    ```css
    /* Fixed width, so names line up down the departures list. */
    .side-due { flex: none; width: 40px; font-size: var(--text-sm); }
    .side-head + .side-item { margin-top: 2px; }
    .side-item + .side-head { margin-top: var(--space-4); }
    ```

- [ ] **Step 4: Run to verify they pass** — modal surface `PASS 64 · modal`; popup still passes. Screenshot the rail.

- [ ] **Step 5: Commit**

```bash
git add modal/modal.html modal/modal.js modal/modal.css test/flows.modal.js
git commit -m "feat: rail splits departures (soonest first) from collections"
```

---

### Task 6: Board columns carry their departure

**Files:**
- Modify: `modal/modal.js` (`boardPanel`)
- Modify: `modal/modal.css` (`.board-panel-dep`)
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: `paintDeparture` (Task 4).

- [ ] **Step 1: Write the failing test** — after `T("both groups can be put up", …)`:

```js
  const flapOf = (id) =>
    document.querySelector(`.board-panel[data-group-id="${id}"] .board-panel-dep .dep-flap`)?.textContent;
  // Every tab in Reading list was ticked earlier, so it has departed.
  T("a finished column says so", flapOf("g-alpha"), "Departed");
  T("a column without a deadline says that", flapOf("g-beta"), "No deadline");
  T("columns count down in tiles",
    document.querySelectorAll('.board-panel[data-group-id="g-alpha"] .board-panel-dep .dep-tile').length > 0, true);
```

- [ ] **Step 2: Run to verify it fails** — FAIL: `got undefined`.

- [ ] **Step 3: Implement** — in `boardPanel`, after `if (collapsed) { … return panel; }` and before building `body`:

```js
  // The column's departure sits under its name: the board is where you compare
  // groups, and when each one leaves is the comparison that matters.
  const dep = document.createElement("div");
  dep.className = "board-panel-dep";
  const tiles = document.createElement("div");
  paintDeparture(tiles, g, "tiles");
  const flap = document.createElement("span");
  paintDeparture(flap, g, "flap");
  dep.append(tiles, flap);
  panel.appendChild(dep);
```

In `modal/modal.css`, after `.board-panel-head`:

```css
.board-panel-dep {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 0.5px solid var(--border);
  background: var(--bg-base);
}
.board-panel-dep .dep-tiles { font-size: var(--text-lg); }
.board-panel-dep .dep-flap { font-size: var(--text-sm); }
```

- [ ] **Step 4: Run to verify it passes** — `PASS 67 · modal`; popup passes. Screenshot the board with both columns open.

- [ ] **Step 5: Commit**

```bash
git add modal/modal.js modal/modal.css test/flows.modal.js
git commit -m "feat: board columns show their departure"
```

---

### Task 7: The popup speaks departures

**Files:**
- Modify: `popup/popup.js` (`renderGroupCard`, `renderSwitcherPanel`, remove `formatDeadline`)
- Modify: `popup/popup.css` (`.group-dep`; remove `.tone-*` and `.group-deadline`)
- Test: `test/flows.popup.js`

**Interfaces:**
- Consumes: `paintDeparture` (Task 4).

- [ ] **Step 1: Write the failing test** — in `test/flows.popup.js`, after `seeded groups render`:

```js
  const flaps = () => [...document.querySelectorAll("#groups .group-dep .dep-flap")].map((f) => f.textContent).sort();
  T("each card shows its departure", flaps(), ["No deadline", "On time"]);
  T("with a compact countdown beside it",
    [...document.querySelectorAll("#groups .group-dep .dep-short")].map((s) => s.textContent).sort(), ["3d", "—"]);
```

- [ ] **Step 2: Run to verify it fails** — `?surface=popup&run=1`: FAIL, `got []`.

- [ ] **Step 3: Implement**
  - Import `paintDeparture` from `../lib/departures.js` in `popup/popup.js`.
  - In `renderGroupCard`, delete `const deadline = formatDeadline(group.deadline);`, change the `.group-right` contents to `<span class="group-dep"></span>`, and after the `innerHTML` assignment add:
    ```js
      const dep = top.querySelector(".group-dep");
      const short = document.createElement("span");
      paintDeparture(short, group, "short");
      const flap = document.createElement("span");
      paintDeparture(flap, group, "flap");
      dep.append(short, flap);
    ```
  - In `renderSwitcherPanel`, delete `const deadline = formatDeadline(group.deadline);`, the `deadlineMeta` constant, and `${deadlineMeta}` from the template; after `head.innerHTML = …` add:
    ```js
      // No deadline, no departure line: the switcher's meta row stays short.
      if (group.deadline != null) {
        const sep = document.createElement("span");
        sep.className = "sw-head-sep";
        sep.textContent = "·";
        const short = document.createElement("span");
        paintDeparture(short, group, "short");
        const flap = document.createElement("span");
        paintDeparture(flap, group, "flap");
        head.querySelector(".sw-head-meta").append(sep, short, flap);
      }
    ```
  - Delete `formatDeadline` and its JSDoc.
  - In `popup/popup.css`, replace `.group-deadline { … }` with:
    ```css
    .group-dep { display: inline-flex; align-items: center; gap: var(--space-2); }
    .group-dep .dep-short { font-size: var(--text-sm); }
    .group-dep .dep-flap { font-size: var(--text-sm); padding: 3px 6px 2px; }
    ```
    and delete the four `.tone-*` rules.

Run: `grep -n "formatDeadline\|tone-\|group-deadline" popup/popup.js popup/popup.css popup/popup.html`
Expected: no output.

- [ ] **Step 4: Run to verify it passes** — popup `PASS 48 · popup`; modal still passes. Screenshot list and switcher layouts.

- [ ] **Step 5: Commit**

```bash
git add popup/popup.js popup/popup.css test/flows.popup.js
git commit -m "feat: popup cards show departure countdown and status"
```

---

### Task 8: Record it

**Files:**
- Modify: `docs/PLAN.md` (Design system table and the group-colours paragraph)
- Modify: `docs/CONVENTIONS.md` (UI section)
- Modify: `docs/CHANGELOG.md` (`[Unreleased]`)

- [ ] **Step 1: PLAN.md** — rename the heading to `## Design system (Departures, 2026-10-02)` and replace the table rows: Personality "Departure board — time is the identity"; Accent "Amber `#FFB000` (dark text on it); actions and boarding only"; UI font Geist; Data font Geist Mono; **Display font** "Doto — countdowns and status flaps only"; Surfaces "Warm black: base `#0B0A08` → surface `#15130F` → card `#1C1915`"; Corners "Tight: 4 / 6 / 8 / 10 px"; **Type scale** "10 / 11 / 12 / 13 / 14 / 16 / 20 / 26 px, tokens only"; **Status** "delayed / boarding / on time / departed / none, from `lib/departures.js`". Update the group-colour paragraph to the new hexes and note yellow renders cyan. Link the spec.

- [ ] **Step 2: CONVENTIONS.md** — under UI, change "Sentence case for all labels…" to add: "The one exception is visual: departure flaps and board column labels are uppercased **in CSS** (`text-transform`); the markup stays sentence case." Add: "**Font sizes come from the type scale** (`--text-2xs` … `--text-2xl`); never a raw px size." Add `lib/departures.js` to the single-sources list: "Deadline status and countdown strings come from `lib/departures.js` — never computed per surface."

- [ ] **Step 3: CHANGELOG.md** — under `[Unreleased]`, add a **Changed** entry: the Departures look (warm black, amber, Doto countdowns), every group shows a departure status — *Delayed / Boarding / On time / Departed / No deadline* — on the group page, rail, board and popup, and the rail splits Departures (soonest first) from Collections. Add a **Fixed** entry: options-page cards no longer touch.

- [ ] **Step 4: Full verification** — `node test/departures.test.mjs`, `node test/concurrent-writes.test.mjs`, `node test/recurrence.test.mjs`; harness modal and popup with `&run=1`; screenshots of the group page, board, popup and options page.

- [ ] **Step 5: Commit**

```bash
git add docs/PLAN.md docs/CONVENTIONS.md docs/CHANGELOG.md docs/superpowers
git commit -m "docs: record the departures design system"
```
