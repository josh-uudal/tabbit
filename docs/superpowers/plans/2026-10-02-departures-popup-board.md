# Departures Popup Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the popup's list layout with a departures board — one row per group, Departures then Collections, comfortable and compact densities, rows that unfold in place, keyboard control, and a Departures header.

**Architecture:** Two pure helpers join `lib/departures.js` (`visitStatus` for collections, `compareDepartures` for ordering). `popup/popup.js` swaps `renderGroupCard` for `renderBoardRow`, reusing `groupActionButtons` (hover tray) and `buildTabTiles` (unfolded body), so every existing action and tab density survives. A new `popupRowStyle` setting picks the row density. The switcher layout is untouched apart from the shared header.

**Tech Stack:** Plain ES modules, MV3. Tests: `node test/departures.test.mjs`; browser flows via `test/harness.html?surface=popup&run=1` (port 8777; refresh changed files with `fetch(f, {cache: "reload"})` first — see the foundation ledger).

**Spec:** `docs/superpowers/specs/2026-10-02-departures-design.md` — "Full redesign", item 1. Mockups: canvas row C (`C-Popup-Compact-Actions`, `B-Popup`).

## Global Constraints

- Every group action available today stays reachable: *Add current tab, Pin, Archive/Restore, Open all, Expand view* — same order in both layouts.
- Colours, fonts and sizes from `config/tokens.css` only; amber for actions and boarding only.
- Status and countdown strings come from `lib/departures.js`, never computed in the popup.
- Markup is sentence case; uppercase only via CSS.
- JSDoc on every function; `@file` headers unchanged.
- Both node suites and both harness surfaces pass at the end of every task.

## Review Focus

1. **A group with no tabs, or every tab done** — its row says so ("No tabs yet" / "Every tab done") and *Continue* is absent rather than opening nothing. (Task 2 implementation; asserted via the row text helper in Task 2.)
2. **Archived groups** — they render as board rows with *Restore*, not *Archive*, and no pin. (Task 2: archived rows reuse `groupActionButtons`, which already handles this.)
3. **Tag filter with only collections, or only departures** — no empty section heading. (Task 2: headings only when their list is non-empty.)
4. **Keyboard focus after a fold** — the row you folded keeps focus after the re-render. (Task 4 test.)
5. **A visit stamped in the future** (clock skew between machines) — reads "now", not a negative time. (Task 1 test.)

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `lib/departures.js` | Modify | + `visitStatus`, `compareDepartures`, `IDLE_AFTER_MS` |
| `test/departures.test.mjs` | Modify | Tests for both |
| `modal/modal.js` | Modify | Rail uses `compareDepartures` |
| `config/constants.js` | Modify | `DEFAULT_SETTINGS.popupRowStyle` |
| `popup/popup.html` | Modify | Header mark + clock, Rows menu, key hints |
| `popup/popup.js` | Modify | Board rows, unfolding, densities, keyboard, ticker |
| `popup/popup.css` | Modify | Board styles replace card styles |
| `icons/icon{16,48,128}.png` | Replace | Amber dot-matrix mark |
| `test/flows.popup.js` | Modify | Board, density, keyboard, header assertions |
| `docs/PLAN.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md` | Modify | Record it |

---

### Task 1: Visit status and departure order

**Files:** Modify `lib/departures.js`, `test/departures.test.mjs`, `modal/modal.js` (rail sort)

**Interfaces:**
- Produces: `visitStatus(lastOpenedAt: number|null, now?) → {kind: "never"|"recent"|"idle", short, clock, status, spoken}`; `compareDepartures(a, b, now?) → number`; `IDLE_AFTER_MS`.

- [ ] **Step 1: Failing tests** — insert before the final `console.log` in `test/departures.test.mjs`:

```js
// --- collections: time since the last visit ------------------------------------
const { visitStatus, compareDepartures, IDLE_AFTER_MS } = await import("../lib/departures.js");
const seen = (ago) => visitStatus(NOW - ago, NOW);
const vpick = (v) => [v.kind, v.short, v.clock, v.status];
check("never opened", vpick(visitStatus(null, NOW)), ["never", "new", "NEW", ""]);
check("never opened is spoken", visitStatus(null, NOW).spoken, "Never opened");
check("30s ago is now", vpick(seen(30 * 1000)), ["recent", "now", "NOW", ""]);
check("just now is spoken", seen(30 * 1000).spoken, "Visited just now");
check("45m ago", seen(45 * M).short, "45m");
check("2h ago", vpick(seen(2 * H + 10 * M)), ["recent", "2h", "2H", ""]);
check("2h ago is spoken", seen(2 * H).spoken, "Last visited 2 hours ago");
check("12 days ago is still recent", vpick(seen(12 * D)), ["recent", "12d", "12D", ""]);
check("30 days ago is idle", vpick(seen(IDLE_AFTER_MS)), ["idle", "30d", "30D", "Idle"]);
check("a visit stamped in the future reads as now", seen(-5 * M).short, "now");

// --- ordering departures -------------------------------------------------------
const grp = (id, deadline, done = 0, n = 2) => ({ id, deadline, tabs: tabs(n, done) });
const order = (list) => [...list].sort((a, b) => compareDepartures(a, b, NOW)).map((x) => x.id);
check("soonest first", order([grp("later", NOW + 3 * D), grp("soon", NOW + H), grp("late", NOW - D)]),
  ["late", "soon", "later"]);
check("departed groups go last, however early their deadline",
  order([grp("finished", NOW - 5 * D, 2), grp("live", NOW + 2 * D)]), ["live", "finished"]);
```

- [ ] **Step 2: Run** `node test/departures.test.mjs` — Expected: FAIL (`visitStatus is not a function`).

- [ ] **Step 3: Implement** — append to the pure half of `lib/departures.js` (after `groupDeparture`):

```js
// --- Collections: time since the last visit -----------------------------------

/** Past this, a collection is idle: worth a nudge, not a nag. */
export const IDLE_AFTER_MS = 30 * DAY;

/**
 * How long since a group was last opened, and every string a surface needs
 * for it. Collections have no deadline, so this is their clock instead.
 * @typedef {Object} Visit
 * @property {"never"|"recent"|"idle"} kind Status.
 * @property {string} short  Compact text: "now", "45m", "2h", "12d", "new".
 * @property {string} clock  Board text: the compact text uppercased.
 * @property {string} status "Idle" past IDLE_AFTER_MS, else "".
 * @property {string} spoken A sentence for assistive tech and tooltips.
 */

/**
 * The visit status for a last-opened timestamp.
 * @param {number|null} lastOpenedAt Epoch ms of the last open, or null.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Visit} The status and its strings.
 */
export function visitStatus(lastOpenedAt, now = Date.now()) {
  if (lastOpenedAt == null) {
    return { kind: "never", short: "new", clock: "NEW", status: "", spoken: "Never opened" };
  }
  // Another machine's clock can stamp a visit slightly in the future; that is
  // "just now", not a negative age.
  const since = Math.max(0, now - lastOpenedAt);
  const mins = Math.floor(since / MINUTE);
  const hours = Math.floor(since / HOUR);
  const days = Math.floor(since / DAY);
  const short = mins < 1 ? "now" : hours < 1 ? `${mins}m` : days < 1 ? `${hours}h` : `${days}d`;
  const idle = since >= IDLE_AFTER_MS;
  return {
    kind: idle ? "idle" : "recent",
    short,
    clock: short.toUpperCase(),
    status: idle ? "Idle" : "",
    spoken: mins < 1 ? "Visited just now" : `Last visited ${spanWords(since)} ago`,
  };
}

/**
 * Order two groups with deadlines on a departures list: soonest first, with
 * departed groups (every tab done) after every live one — finished work
 * should not sit above something still boarding.
 * @param {import("./models.js").TabGroup} a A group with a deadline.
 * @param {import("./models.js").TabGroup} b Another.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {number} A sort comparator result.
 */
export function compareDepartures(a, b, now = Date.now()) {
  const gone = (g) => (groupDeparture(g, now).kind === "departed" ? 1 : 0);
  return gone(a) - gone(b) || a.deadline - b.deadline;
}
```

In `modal/modal.js`, import `compareDepartures` alongside `paintDeparture`, and in `renderSidebar` replace `.sort((a, b) => a.deadline - b.deadline)` with `.sort((a, b) => compareDepartures(a, b))`; update the comment above it to "Departures run soonest first, finished ones last."

- [ ] **Step 4: Run** `node test/departures.test.mjs` — Expected: `38 passed, 0 failed`. Harness modal still passes.

- [ ] **Step 5: Commit** — `feat: visit status for collections, departed groups sort last`

---

### Task 2: Board rows replace list cards

**Files:** Modify `popup/popup.js`, `popup/popup.css`, `test/flows.popup.js`

**Interfaces:**
- Consumes: `paintDeparture`, `visitStatus`, `compareDepartures` (Task 1), `nextUndoneTab` (`lib/storage.js`).
- Produces: rows `div.group.dep-row[data-group-id]` › `.dep-row-head` › (`.dep-row-time` › `.dep-row-clock`, `.dep-row-status`), `button.row-toggle[aria-expanded]` (› `.row-name`, `.row-next`), `.row-count`, `.group-actions`; unfolded `.dep-row-body` › tiles + `.dep-row-bar` › `.row-btn`. Section heads `.board-head` › `.board-head-title`.

- [ ] **Step 1: Failing tests** — in `test/flows.popup.js`, replace the three assertions from `seeded groups render` through `with a compact countdown beside it` with:

```js
  // --- the board ---------------------------------------------------------------
  const rows = () => [...document.querySelectorAll("#groups .dep-row")];
  const rowOf = (id) => document.querySelector(`#groups .dep-row[data-group-id="${id}"]`);
  T("seeded groups render as board rows", rows().length, 2);
  T("the board splits departures from collections",
    [...document.querySelectorAll("#groups .board-head-title")].map((h) => h.textContent),
    ["Departures", "Collections"]);
  T("a departure counts down", rowOf("g-alpha").querySelector(".dep-row-clock").textContent, "3d");
  T("with its status under the clock", rowOf("g-alpha").querySelector(".dep-row-status").textContent, "On time");
  T("and says what is next", rowOf("g-alpha").querySelector(".row-next").textContent, "Next: Chapter one");
  T("a collection shows its last visit instead", rowOf("g-beta").querySelector(".dep-row-clock").textContent, "new");
  T("and carries no departure status", rowOf("g-beta").querySelector(".dep-flap"), null);
  T("an empty group says so", rowOf("g-beta").querySelector(".row-next").textContent, "No tabs yet");
  T("rows start folded", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "false");

  rowOf("g-alpha").querySelector(".row-toggle").click();
  await wait(300);
  T("a row unfolds in place", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "true");
  T("to its tabs", rowOf("g-alpha").querySelectorAll(".dep-row-body .sw-tile").length >= 1, true);
  T("with continue, open all and add-this-tab",
    [...rowOf("g-alpha").querySelectorAll(".dep-row-bar .row-btn")].map((b) => b.textContent),
    ["Continue", "Open all", "+ This tab"]);
  chrome._log.length = 0;
  rowOf("g-alpha").querySelector(".row-btn-primary").click();
  await wait(300);
  T("continue opens the next undone tab",
    chrome._log.filter((e) => e.api === "tabs.create").map((e) => e.url), ["https://example.com/one"]);
  rowOf("g-alpha").querySelector(".row-toggle").click();
  await wait(300);
  T("and folds back", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "false");
```

Change the flip assertion's selector from `#groups .group-dep .dep-short` to `#groups .dep-row .dep-short`, and the caret assertion to:

```js
  T("the fold toggle stays outside the tray — it is not hover furniture",
    !!card.querySelector(".dep-row-head > .row-toggle") && !card.querySelector(".group-actions .row-toggle"), true);
```

- [ ] **Step 2: Run** the popup harness — Expected: FAIL (`seeded groups render as board rows` got 0).

- [ ] **Step 3: Implement in `popup/popup.js`**
  - Imports: add `nextUndoneTab` to the `../lib/storage.js` import; `visitStatus, compareDepartures` to the `../lib/departures.js` import.
  - Replace the `collapsedGroups` declaration with:
    ```js
    /** Board rows unfolded to show their tabs. Cosmetic, so localStorage. */
    const expandedGroups = new Set(JSON.parse(localStorage.getItem("tabbit-expanded-groups") || "[]"));
    /** After a fold or unfold, this row's toggle takes focus back post-render. */
    let focusRowId = null;
    ```
  - Replace `renderGroupList` with:
    ```js
    /**
     * Board layout: groups with a deadline as Departures, soonest first, then the
     * rest as Collections. A heading only appears over a section with rows in it.
     * @param {import("../lib/models.js").TabGroup[]} shown The groups to list.
     * @returns {void}
     */
    function renderGroupList(shown) {
      const wrap = document.getElementById("groups");
      wrap.innerHTML = "";
      const departures = shown.filter((g) => g.deadline != null).sort((a, b) => compareDepartures(a, b));
      const collections = shown.filter((g) => g.deadline == null);
      if (departures.length) {
        wrap.appendChild(boardHead("Due in", "Departures", departures.length));
        departures.forEach((g) => wrap.appendChild(renderBoardRow(g)));
      }
      if (collections.length) {
        wrap.appendChild(boardHead("Visited", "Collections", collections.length));
        collections.forEach((g) => wrap.appendChild(renderBoardRow(g)));
      }
      if (focusRowId) {
        wrap.querySelector(`.dep-row[data-group-id="${CSS.escape(focusRowId)}"] .row-toggle`)?.focus();
        focusRowId = null;
      }
    }

    /**
     * A section heading over board rows, laid out on the rows' own columns.
     * @param {string} timeLabel What the time column means here.
     * @param {string} title The section name.
     * @param {number} count How many rows follow.
     * @returns {HTMLElement} The heading row.
     */
    function boardHead(timeLabel, title, count) {
      const head = document.createElement("div");
      head.className = "board-head";
      head.innerHTML =
        `<span>${escapeHtml(timeLabel)}</span>` +
        `<span><span class="board-head-title">${escapeHtml(title)}</span> · ${count}</span>` +
        `<span>Tabs</span><span class="board-head-status">Status</span>`;
      return head;
    }
    ```
  - Replace `renderGroupCard` and `toggleGroupCollapsed` with:
    ```js
    /**
     * One board row: the group's clock, its name and what is next, its tab count,
     * and its actions one hover away. The name is the fold toggle; unfolded, the
     * row shows its tabs and the three things you most often do next.
     * @param {import("../lib/models.js").TabGroup} group The group.
     * @param {{archived?: boolean}} [opts] Archived rows get Restore in their tray.
     * @returns {HTMLElement} The row.
     */
    function renderBoardRow(group, { archived = false } = {}) {
      const open = expandedGroups.has(group.id);
      const row = document.createElement("div");
      row.className = "group dep-row" + (open ? " is-open" : "") + (archived ? " is-archived" : "");
      row.dataset.groupId = group.id;
      const done = group.tabs.filter((t) => t.done).length;
      const next = nextUndoneTab(group);

      const head = document.createElement("div");
      head.className = "dep-row-head";

      // The time column: a departure for a group with a deadline, the last visit
      // for a collection — a collection has nowhere to be by any time.
      const time = document.createElement("div");
      time.className = "dep-row-time";
      const clock = document.createElement("span");
      clock.className = "dep-row-clock";
      const status = document.createElement("span");
      status.className = "dep-row-status";
      if (group.deadline != null) {
        paintDeparture(clock, group, "short", intro());
        paintDeparture(status, group, "flap");
      } else {
        const visit = visitStatus(group.lastOpenedAt ?? null);
        clock.classList.add("dep-visit");
        clock.dataset.kind = visit.kind;
        clock.textContent = visit.short;
        clock.title = visit.spoken;
        status.classList.add("dep-visit-status");
        status.textContent = visit.status;
      }
      time.append(clock, status);

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "row-toggle";
      toggle.setAttribute("aria-expanded", String(open));
      const nextText = next ? `Next: ${next.title}` : group.tabs.length ? "Every tab done" : "No tabs yet";
      toggle.innerHTML =
        `<svg class="row-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>` +
        `<span class="row-bar" style="background:${GROUP_COLOR_HEX[group.color]}"></span>` +
        `<span class="row-name">${escapeHtml(group.name)}</span>` +
        `<span class="row-next">${escapeHtml(nextText)}</span>`;
      toggle.addEventListener("click", () => toggleRow(group.id));

      const count = document.createElement("span");
      count.className = "row-count mono";
      count.textContent = `${done}/${group.tabs.length}`;

      const actions = document.createElement("div");
      actions.className = "group-actions";
      actions.append(...groupActionButtons(group));

      head.append(time, toggle, count, actions);
      row.appendChild(head);
      if (open) row.appendChild(renderRowBody(group, next));
      return row;
    }

    /**
     * An unfolded row's body: its tabs at the chosen tab density, then Continue
     * (when something is left), Open all and + This tab.
     * @param {import("../lib/models.js").TabGroup} group The group.
     * @param {import("../lib/models.js").SavedTab|null} next Its next undone tab.
     * @returns {HTMLElement} The body.
     */
    function renderRowBody(group, next) {
      const body = document.createElement("div");
      body.className = "dep-row-body";
      body.appendChild(buildTabTiles(group, tileGridClass(), "group-tablist"));

      const bar = document.createElement("div");
      bar.className = "dep-row-bar";
      const button = (label, cls, onClick) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = cls;
        b.textContent = label;
        b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
        return b;
      };
      if (next) bar.appendChild(button("Continue", "row-btn row-btn-primary", () => openSwitcherTab(group, next)));
      bar.append(
        button("Open all", "row-btn", () => openAllTabs(group)),
        button("+ This tab", "row-btn", () => addCurrentTabToGroup(group)),
      );
      body.appendChild(bar);
      return body;
    }

    /**
     * Fold or unfold a board row, remember it, and keep focus on its toggle.
     * @param {string} groupId The group id.
     * @returns {void}
     */
    function toggleRow(groupId) {
      if (expandedGroups.has(groupId)) expandedGroups.delete(groupId);
      else expandedGroups.add(groupId);
      localStorage.setItem("tabbit-expanded-groups", JSON.stringify([...expandedGroups]));
      focusRowId = groupId;
      rerender();
    }
    ```
  - In `renderArchived`, replace `renderGroupCard(g, { archived: true })` with `renderBoardRow(g, { archived: true })`.

Run: `grep -n "renderGroupCard\|collapsedGroups\|toggleGroupCollapsed\|group-dep" popup/popup.js` — Expected: no output.

- [ ] **Step 4: Styles** — in `popup/popup.css`, replace everything from `/* --- Group card (list view) --- */` up to (not including) `/* The tab rows inside a card` with:

```css
/* --- Departure board (list layout) ---
   One row per group on a shared grid: time | name + what's next | tabs. The
   heads sit on the same columns, so the board reads as a timetable. */
.board-head,
.dep-row-head {
  display: grid; grid-template-columns: 84px minmax(0, 1fr) 44px;
  align-items: center; column-gap: var(--space-3);
  padding: 0 var(--space-3);
}
.board-head {
  height: 26px;
  font-family: var(--font-mono); font-size: var(--text-2xs);
  letter-spacing: 0.12em; text-transform: uppercase; color: var(--text-tertiary);
  border-bottom: 0.5px solid var(--border);
}
.board-head-status { display: none; }
.dep-row + .board-head { margin-top: var(--space-4); }

.dep-row { position: relative; border-bottom: 0.5px solid var(--border); }
.dep-row:hover, .dep-row.is-open { background: var(--bg-surface); }
.dep-row-head { position: relative; padding-top: 10px; padding-bottom: 10px; }

.dep-row-time { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dep-row-clock {
  font-family: var(--font-display); font-weight: 900; font-size: var(--text-xl);
  line-height: 1; white-space: nowrap; color: var(--dep-color, var(--text-secondary));
}
/* paintDeparture marks the clock .dep-short (mono); on the board it is a board. */
.dep-row-clock.dep-short { font-family: var(--font-display); font-weight: 900; }
.dep-visit { color: var(--text-secondary); }
.dep-visit[data-kind="never"] { color: var(--text-tertiary); }
.dep-visit[data-kind="idle"] { color: var(--warning); }
/* Status under the clock is a word, not a flap: the clock already carries the
   colour, and a filled flap on every row would be a wall of badges. */
.dep-row-time .dep-flap,
.dep-visit-status {
  font-family: var(--font-mono); font-size: var(--text-2xs); font-weight: 600;
  letter-spacing: 0.1em; text-transform: uppercase;
  padding: 0; border: 0; background: none; line-height: 1.2;
  color: var(--dep-color);
}
.dep-row-time .dep-flap[data-kind="ontime"],
.dep-row-time .dep-flap[data-kind="departed"] { color: var(--status-ontime); }
.dep-row-time .dep-flap[data-kind="none"] { color: var(--text-tertiary); }
.dep-visit-status { color: var(--warning); }
.dep-visit-status:empty { display: none; }

.row-toggle {
  display: grid; grid-template-columns: 12px 4px minmax(0, 1fr);
  align-items: center; column-gap: var(--space-2); row-gap: 4px;
  min-width: 0; padding: 2px 0; margin: 0;
  background: transparent; border: 0; border-radius: var(--radius-sm);
  font-family: var(--font-ui); color: var(--text-primary);
  text-align: left; cursor: pointer;
}
.row-toggle:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-soft); }
.row-chevron { color: var(--text-tertiary); transition: transform 0.15s ease; }
.dep-row.is-open .row-chevron { transform: rotate(90deg); }
.row-bar { width: 4px; height: 14px; border-radius: 1px; }
.row-name {
  font-size: var(--text-base); font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.row-next {
  grid-column: 3; font-size: var(--text-sm); color: var(--text-tertiary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.row-count { font-size: var(--text-xs); color: var(--text-secondary); text-align: right; }

/* The per-group actions are hover furniture: five icons on every row is a wall
   of buttons nobody is reading. They float over the row's right edge, on the
   row's own background, so revealing them moves nothing — and pointer-events
   go with the opacity, so a resting row has no invisible click targets.
   Keyboard users get them via :focus-within; an unfolded row keeps them. */
.group-actions {
  position: absolute; right: var(--space-3); top: 50%; transform: translateY(-50%);
  display: flex; align-items: center; gap: 2px; padding-left: var(--space-3);
  background: var(--bg-surface);
  opacity: 0; pointer-events: none;
  transition: opacity 0.12s ease;
}
.group:hover .group-actions,
.group:focus-within .group-actions { opacity: 1; pointer-events: auto; }
.dep-row.is-open .group-actions { opacity: 1; pointer-events: auto; }
.group.is-archived { opacity: 0.72; }
.group.is-archived:hover { opacity: 1; }

.dep-row-body { padding: 0 var(--space-3) var(--space-3) calc(84px + var(--space-3) * 2); }
.dep-row-body .group-tablist { padding: 0; }
.dep-row-bar { display: flex; gap: 6px; margin-top: var(--space-2); }
.row-btn {
  height: 28px; padding: 0 10px; border-radius: var(--radius-md);
  background: var(--bg-card); border: 0.5px solid var(--border-strong);
  font-family: var(--font-ui); font-size: var(--text-sm); color: var(--text-primary);
  cursor: pointer;
}
.row-btn:hover { background: var(--bg-hover); }
.row-btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.row-btn-primary:hover { background: var(--accent-dim); border-color: var(--accent-dim); }

/* Kept for the switcher's head, which still shows a colour square. */
.group-color { width: 10px; height: 10px; border-radius: 3px; flex: none; }
```

Run: `grep -n "\.caret\|\.group-top\|\.group-id\|\.group-name\|\.group-badge\|\.group-right\|\.group-dep" popup/popup.css popup/popup.js` — Expected: no output (switcher uses `.group-color` only).

- [ ] **Step 5: Run** popup harness → `PASS` (Task 0 count 51 − 3 replaced + 15 new + flip/caret unchanged = **63**); modal harness passes.

- [ ] **Step 6: Commit** — `feat: popup list becomes a departures board`

---

### Task 3: Compact rows

**Files:** Modify `config/constants.js`, `popup/popup.html`, `popup/popup.js`, `popup/popup.css`, `test/flows.popup.js`

**Interfaces:** Produces setting `popupRowStyle: "comfortable"|"compact"`; menu buttons `.view-opt[data-rows]`; `#groups.is-compact-rows`.

- [ ] **Step 1: Failing tests** — after the board block in `test/flows.popup.js`:

```js
  // --- compact rows ----------------------------------------------------------------
  T("the view button names the board", $("view-btn-label").textContent, "Board · Comfortable rows");
  document.querySelector(".view-opt[data-rows='compact']").click();
  await wait(300);
  T("compact rows are one line",
    document.querySelector("#groups .dep-row-head").getBoundingClientRect().height <= 34, true);
  T("and drop the next-tab line", getComputedStyle(document.querySelector("#groups .row-next")).display, "none");
  T("status moves into its own column",
    getComputedStyle(document.querySelector("#groups .board-head-status")).display !== "none", true);
  T("the choice is saved", (await chrome.storage.local.get("settings")).settings.popupRowStyle, "compact");
  T("and named on the button", $("view-btn-label").textContent, "Board · Compact rows");
  document.querySelector(".view-opt[data-rows='comfortable']").click();
  await wait(300);
  T("comfortable comes back", $("view-btn-label").textContent, "Board · Comfortable rows");
```

- [ ] **Step 2: Run** — Expected: FAIL (`got "List · Compact"`).

- [ ] **Step 3: Implement**
  - `config/constants.js` `DEFAULT_SETTINGS`, after `popupLayout`:
    ```js
      // Board row density in the popup's list layout: "comfortable" (countdown
      // over status, name over what's next) or "compact" (one line per group).
      popupRowStyle: "comfortable",
    ```
  - `popup/popup.html`: in the layout option `data-layout="list"`, change `<b>List</b><em>Every group, all tabs</em>` to `<b>Board</b><em>Every group, soonest first</em>`; change the Density label text to `Tabs`; and insert before that Tabs label's preceding divider a Rows section:
    ```html
            <div class="view-pop-divider" data-rows-only></div>
            <span class="view-pop-label" data-rows-only>Rows</span>
            <button type="button" class="view-opt" data-rows="comfortable" role="menuitemradio">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="7" rx="1"/><rect x="3" y="13" width="18" height="7" rx="1"/></svg>
              <span class="view-opt-text"><b>Comfortable</b><em>Countdown, status, what's next</em></span>
              <svg class="view-opt-tick" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
            </button>
            <button type="button" class="view-opt" data-rows="compact" role="menuitemradio">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18M3 10h18M3 15h18M3 20h18"/></svg>
              <span class="view-opt-text"><b>Compact</b><em>One line per group</em></span>
              <svg class="view-opt-tick" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
            </button>
    ```
  - `popup/popup.js`:
    - after `DENSITY_LABELS`: `const ROW_LABELS = { comfortable: "Comfortable rows", compact: "Compact rows" };`
    - in `applyViewMode`, set the label to `list ? \`Board · ${ROW_LABELS[settings.popupRowStyle] ?? ROW_LABELS.comfortable}\` : \`Switcher · ${DENSITY_LABELS[settings.previewStyle] ?? "Compact"}\``; toggle `#groups` class `is-compact-rows` when `settings.popupRowStyle === "compact"`; hide `[data-rows]` and `[data-rows-only]` elements when not in list layout; mark `.view-opt[data-rows]` active/aria-checked like the density options.
    - add:
      ```js
      /**
       * Switch board row density, persist it, and repaint.
       * @param {"comfortable"|"compact"} style The row density.
       * @returns {Promise<void>}
       */
      async function setRowStyle(style) {
        if (style === settings.popupRowStyle) return;
        settings = await updateSettings({ popupRowStyle: style });
        applyViewMode();
        await renderMain();
      }
      ```
    - in `wireStaticControls`, wire `.view-opt[data-rows]` like the density options, calling `setRowStyle`.
  - `popup/popup.css`, after the board block:
    ```css
    /* Compact rows: one line, status in its own column on the right. The time
       column's children join the row grid directly (display: contents). */
    #groups.is-compact-rows .board-head,
    #groups.is-compact-rows .dep-row-head { grid-template-columns: 64px minmax(0, 1fr) 44px 92px; }
    #groups.is-compact-rows .board-head-status { display: block; }
    #groups.is-compact-rows .dep-row-head { padding-top: 5px; padding-bottom: 5px; }
    #groups.is-compact-rows .dep-row-time { display: contents; }
    #groups.is-compact-rows .dep-row-clock { grid-column: 1; grid-row: 1; font-size: var(--text-md); }
    #groups.is-compact-rows .row-toggle { grid-column: 2; grid-row: 1; }
    #groups.is-compact-rows .row-count { grid-column: 3; grid-row: 1; }
    #groups.is-compact-rows .dep-row-status { grid-column: 4; grid-row: 1; }
    #groups.is-compact-rows .row-next { display: none; }
    #groups.is-compact-rows .row-name { font-size: var(--text-md); font-weight: 500; }
    #groups.is-compact-rows .dep-row-body { padding-left: calc(64px + var(--space-3) * 2); }
    ```

- [ ] **Step 4: Run** — popup `PASS 71`; modal passes.
- [ ] **Step 5: Commit** — `feat: compact board rows in the popup`

---

### Task 4: Keyboard

**Files:** Modify `popup/popup.html`, `popup/popup.js`, `popup/popup.css`, `test/flows.popup.js`

- [ ] **Step 1: Failing tests** — after the compact block:

```js
  // --- keyboard ---------------------------------------------------------------------
  const toggles = () => [...document.querySelectorAll("#groups .row-toggle")];
  const key = (el, k) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  toggles()[0].focus();
  key(toggles()[0], "ArrowDown");
  T("down moves to the next row", document.activeElement === toggles()[1], true);
  key(toggles()[1], "k");
  T("k moves back up", document.activeElement === toggles()[0], true);
  key(toggles()[0], "ArrowRight");
  await wait(300);
  T("right unfolds the row", toggles()[0].getAttribute("aria-expanded"), "true");
  T("and focus stays on it", document.activeElement === toggles()[0], true);
  key(toggles()[0], "ArrowLeft");
  await wait(300);
  T("left folds it again", toggles()[0].getAttribute("aria-expanded"), "false");
  chrome._log.length = 0;
  key(toggles()[0], "o");
  await wait(300);
  T("o opens the whole group", chrome._log.filter((e) => e.api === "tabs.create").length, 2);
  T("the keys are written down under the board", $("board-keys").hidden, false);
```

- [ ] **Step 2: Run** — FAIL (`down moves to the next row` false).

- [ ] **Step 3: Implement**
  - `popup/popup.html`, inside `#view-list` after `<div id="groups"></div>`:
    ```html
        <p id="board-keys" class="board-keys"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>→</kbd> unfold · <kbd>A</kbd> add this tab · <kbd>O</kbd> open all</p>
    ```
  - `popup/popup.js`: keep `boardGroups` — `/** The groups on the board right now, by id, for keyboard actions. */ let boardGroups = new Map();` — filled in `renderGroupList` (`boardGroups = new Map(shown.map((g) => [g.id, g]));`), and add:
    ```js
    /**
     * Keyboard control for the board: arrows (or j/k) move between rows, right
     * and left fold, A adds the current tab to the focused group, O opens it all.
     * Enter and Space already work — the row's name is a button.
     * @param {KeyboardEvent} e The keydown.
     * @returns {void}
     */
    function onBoardKey(e) {
      const toggle = e.target.closest?.(".row-toggle");
      if (!toggle || e.ctrlKey || e.metaKey || e.altKey) return;
      const toggles = [...document.querySelectorAll("#groups .row-toggle")];
      const i = toggles.indexOf(toggle);
      const id = toggle.closest(".dep-row").dataset.groupId;
      const open = toggle.getAttribute("aria-expanded") === "true";
      const group = boardGroups.get(id);
      switch (e.key) {
        case "ArrowDown": case "j": toggles[i + 1]?.focus(); break;
        case "ArrowUp": case "k": toggles[i - 1]?.focus(); break;
        case "ArrowRight": if (!open) toggleRow(id); break;
        case "ArrowLeft": if (open) toggleRow(id); break;
        case "a": case "A": if (group) addCurrentTabToGroup(group); break;
        case "o": case "O": if (group) openAllTabs(group); break;
        default: return;
      }
      e.preventDefault();
    }
    ```
    and in `wireStaticControls`: `document.getElementById("groups").addEventListener("keydown", onBoardKey);`
  - `popup/popup.css`:
    ```css
    .board-keys {
      margin: var(--space-3) var(--space-3) 0;
      font-family: var(--font-mono); font-size: var(--text-2xs); color: var(--text-tertiary);
    }
    .board-keys kbd {
      font-family: var(--font-mono); color: var(--text-secondary);
      border: 0.5px solid var(--border-strong); border-radius: 3px; padding: 0 4px; margin-right: 2px;
    }
    ```

- [ ] **Step 4: Run** — popup `PASS 80`; modal passes.
- [ ] **Step 5: Commit** — `feat: keyboard control for the popup board`

---

### Task 5: Header, clock, ticker, icons

**Files:** Modify `popup/popup.html`, `popup/popup.js`, `popup/popup.css`, `test/flows.popup.js`; replace `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`

- [ ] **Step 1: Failing tests** — at the end of the boot section in `test/flows.popup.js`:

```js
  // --- header ------------------------------------------------------------------------
  T("the brand mark is set in the display face",
    getComputedStyle(document.querySelector(".brand-mark")).fontFamily.startsWith("Doto"), true);
  T("the clock reads the time", /^\d\d:\d\d$/.test($("clock").textContent), true);
  T("save window is the primary action", getComputedStyle($("save-window-btn")).backgroundColor, "rgb(255, 176, 0)");
```

- [ ] **Step 2: Run** — FAIL (no `.brand-mark`).

- [ ] **Step 3: Implement**
  - `popup/popup.html`: replace the `<img class="brand-logo" …>` with `<span class="brand-mark" aria-hidden="true">T</span>`; after `brand-name` add `<span id="clock" class="brand-clock" aria-hidden="true"></span>`; change the Save window button's class from `btn-new btn-new-ghost` to `btn-new btn-new-primary`.
  - `popup/popup.js`: import `refreshDepartures`; add
    ```js
    /**
     * Paint the header clock as local HH:MM — the board's own time, so "17:58
     * left" has something to be measured against.
     * @returns {void}
     */
    function paintClock() {
      const d = new Date();
      document.getElementById("clock").textContent =
        `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
    ```
    and at the end of `init`:
    ```js
      paintClock();
      // A popup left open keeps counting: the clock and every countdown on it.
      setInterval(() => { paintClock(); refreshDepartures(); }, 1000);
    ```
  - `popup/popup.css`: replace the `.brand-logo` rule with
    ```css
    .brand-mark {
      width: 20px; height: 20px; flex: none; border-radius: var(--radius-sm);
      display: grid; place-content: center;
      background: var(--accent); color: var(--on-accent);
      font-family: var(--font-display); font-weight: 900; font-size: 15px; line-height: 1;
    }
    .brand-clock {
      font-family: var(--font-display); font-weight: 900; font-size: var(--text-lg);
      color: var(--accent-text); letter-spacing: 0.04em; margin-left: var(--space-1);
    }
    ```
    and add after `.btn-new-ghost:hover`:
    ```css
    .btn-new-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
    .btn-new-primary:hover { background: var(--accent-dim); border-color: var(--accent-dim); color: var(--on-accent); }
    ```
    (`15px` on `.brand-mark` is a glyph fitted to a 20px tile, not text size — the one sanctioned raw size; note it in a comment.)
  - Icons — draw the same mark (amber tile, dark dot-matrix T) at 16/48/128 with PIL, supersampled:
    ```bash
    python - <<'EOF'
    from PIL import Image, ImageDraw
    BIG = 512
    img = Image.new("RGBA", (BIG, BIG), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, BIG - 1, BIG - 1], radius=96, fill=(255, 176, 0, 255))
    # 5 x 7 dot-matrix T: full top row, then the centre column.
    dots = [(c, 0) for c in range(5)] + [(2, r) for r in range(1, 7)]
    cell, r = 52, 21
    ox, oy = (BIG - 5 * cell) // 2, (BIG - 7 * cell) // 2
    for c, row in dots:
        cx, cy = ox + c * cell + cell // 2, oy + row * cell + cell // 2
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(26, 18, 0, 255))
    for size in (16, 48, 128):
        img.resize((size, size), Image.LANCZOS).save(f"icons/icon{size}.png")
    EOF
    ```
    Expected: three PNGs at 16/48/128 px (`python -c "from PIL import Image;[print(Image.open(f'icons/icon{s}.png').size) for s in (16,48,128)]"`).

- [ ] **Step 4: Run** — popup `PASS 83`; modal passes.
- [ ] **Step 5: Commit** — `feat: departures header, live popup clock, new icons`

---

### Task 6: Record it

- [ ] **Step 1:** `docs/PLAN.md` — where the popup layouts are described, replace *list* with the **board** (Departures / Collections rows, comfortable / compact, unfold in place, keyboard) and note the switcher remains.
- [ ] **Step 2:** `docs/ARCHITECTURE.md` — `popup/popup.js` row: "Two layouts at one width — **board** (Departures then Collections, one row per group, unfolding to its tabs) and **switcher** …".
- [ ] **Step 3:** `docs/CHANGELOG.md` `[Unreleased]` → **Changed**: the popup board, compact rows, keyboard, header clock and icons.
- [ ] **Step 4:** Full run — node suites, both harness surfaces.
- [ ] **Step 5: Commit** — `docs: record the popup board`
