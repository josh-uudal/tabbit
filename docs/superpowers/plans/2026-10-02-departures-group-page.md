# Departures Group Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the group page the Departures layout — a large tile countdown with its flap and exact departure time on the right of the header, a segmented progress bar (one segment per tab) on the header and every board column, and a *timetable* tab density (No. / tab / saved / status) that becomes the default.

**Architecture:** One new pure helper (`departureTime`) in `lib/departures.js` for the exact-time label; one DOM helper (`progressSegments`) in `modal/modal.js` shared by the header and the board. The timetable is a fourth tab density: `renderTabCard` adds three cells (number, saved, status) only in that style, so selection, drag, keyboard reorder, the detail panel and checkboxes are untouched; CSS lays the card out as a timetable row. The header keeps its DOM; CSS grid moves the departure block to the right.

**Tech Stack:** ES modules, MV3. Tests: `node test/departures.test.mjs`; `test/harness.html?surface=modal&run=1` (refresh changed files first).

**Spec:** `docs/superpowers/specs/2026-10-02-departures-design.md` — "Full redesign", item 2. Mockups: canvas `B-Group`, `B-Board`.

## Global Constraints

- Thumbnail density stays available — page previews are not removed.
- Colours, fonts, sizes from tokens only (add a token rather than a raw size).
- Status strings from `lib/departures.js`; sentence case in markup.
- Existing modal flows keep passing; the harness seeds `modalTabStyle: "thumb"` so tests written for cards still exercise cards.

## Review Focus

1. **A group with more tabs than segments can show (30 tabs)** — the bar becomes continuous instead of 30 hairline slivers. (Task 2 test.)
2. **A group with no tabs** — the progress bar is empty, not missing, and does not divide by zero. (Task 2 test.)
3. **Timetable with a filter or a non-manual sort** — numbering follows what is on screen, and no grip is offered when reordering is off. (Task 3 — numbering by visible index; grip logic unchanged.)
4. **Narrow window** — the header countdown shrinks rather than pushing the summary off screen. (Task 1 media query.)
5. **No deadline** — the exact-time label reads "No deadline", not "Departs Invalid Date". (Task 1 unit test.)

---

### Task 1: Header — the countdown moves right, with its exact time

**Files:** Modify `lib/departures.js`, `test/departures.test.mjs`, `config/tokens.css`, `modal/modal.html`, `modal/modal.js`, `modal/modal.css`, `test/flows.modal.js`, `test/harness.html`

**Interfaces:** Produces `departureTime(deadline: number|null, locale?) → string` ("Departs Sat 4 Oct, 08:00" / "No deadline"); token `--text-board`.

- [ ] **Step 1: Failing tests**
  - `test/departures.test.mjs`, before the summary line:
    ```js
    // --- the exact departure time ----------------------------------------------------
    const { departureTime } = await import("../lib/departures.js");
    check("no deadline has no time", departureTime(null, "en-GB"), "No deadline");
    check("a deadline reads as a departure time",
      departureTime(Date.parse("2026-10-03T08:00:00"), "en-GB"), "Departs Sat 3 Oct, 08:00");
    ```
  - `test/flows.modal.js`, after the departure-header block:
    ```js
      T("the header says exactly when it departs", $("m-dep-label").textContent.startsWith("Departs "), true);
      T("on the right of the header, at board size",
        getComputedStyle($("m-dep-tiles")).fontSize, "40px");
    ```
  - `test/harness.html`: add `modalTabStyle: "thumb",` to the seeded `settings` (see Task 3; harmless now).

- [ ] **Step 2: Run** both — FAIL (`departureTime is not a function`; `m-dep-label` null).

- [ ] **Step 3: Implement**
  - `lib/departures.js`, pure half, after `groupDeparture`:
    ```js
    /**
     * The exact moment a group departs, as a label: "Departs Sat 3 Oct, 08:00".
     * The countdown says how long; this says when, which a countdown can't.
     * @param {number|null} deadline Epoch ms, or null.
     * @param {string} [locale] BCP 47 locale; defaults to the browser's.
     * @returns {string} The label, or "No deadline".
     */
    export function departureTime(deadline, locale = undefined) {
      if (deadline == null) return "No deadline";
      const d = new Date(deadline);
      const day = d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
      const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
      return `Departs ${day.replace(",", "")}, ${time}`;
    }
    ```
  - `config/tokens.css` type scale: `--text-board: 40px;   /* the header's departure tiles */`.
  - `modal/modal.html`: in `.dep-block`, change `<span class="bar-label">Departs</span>` to `<span id="m-dep-label" class="bar-label"></span>`.
  - `modal/modal.js` `render`, after painting the tiles: `document.getElementById("m-dep-label").textContent = departureTime(group.deadline);` (import `departureTime`).
  - `modal/modal.css`: replace the `.head-status` rule, `.bars`, `.dep-block` and `#m-dep-tiles` rules with:
    ```css
    /* The status row is two columns: what this group is (summary, progress) on
       the left, when it leaves on the right — the board's big clock. */
    .head-status {
      display: grid; grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: "summary dep" "progress dep";
      align-items: end; gap: var(--space-2) var(--space-6);
      margin-top: var(--space-3);
    }
    .summary { grid-area: summary; }
    .bars { display: contents; }
    .bars > .bar-block { grid-area: progress; max-width: 420px; }
    .dep-block { grid-area: dep; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
    .dep-block .bar-head { gap: var(--space-3); }
    #m-dep-tiles { font-size: var(--text-board); }
    @media (max-width: 720px) {
      #m-dep-tiles { font-size: var(--text-xl); }
    }
    ```
    (keep `.head-status[hidden] { display: none; }` above it, and drop `flex: 1 1 260px` from `.summary`.)

- [ ] **Step 4: Run** — node `40 passed`; modal harness PASS (83 + 2).
- [ ] **Step 5: Commit** — `feat: header countdown on the right, with its exact departure time`

---

### Task 2: Segmented progress, header and board

**Files:** Modify `modal/modal.html`, `modal/modal.js`, `modal/modal.css`, `test/flows.modal.js`

**Interfaces:** Produces `progressSegments(group) → HTMLElement` (`.segs` › `.seg[.is-done]`, or `.segs.is-continuous` › `.seg-fill`), with `role="img"` and `aria-label="N of M done"`.

- [ ] **Step 1: Failing tests** — in `test/flows.modal.js`:
  - replace the assertion `progress fills in the group's own colour, not the accent` with:
    ```js
      const segs = () => [...document.querySelectorAll("#m-progress .seg")];
      T("progress is one segment per tab", segs().length, 2);
      T("the done one is filled", segs().filter((s) => s.classList.contains("is-done")).length, 1);
      T("in the group's own colour, not the accent",
        css(document.querySelector("#m-progress .seg.is-done"), "backgroundColor"), "rgb(91, 155, 255)");
      T("and says so to a screen reader", $("m-progress").firstElementChild.getAttribute("aria-label"), "1 of 2 done");
    ```
  - after `progress follows` (`"2 / 2 done"`):
    ```js
      T("both segments fill when both are done",
        [...document.querySelectorAll("#m-progress .seg.is-done")].length, 2);
    ```
  - after `columns count down in tiles`:
    ```js
      T("board columns show their progress as segments too",
        document.querySelectorAll(".board-panel:not(.is-collapsed) .board-panel-dep .seg").length > 0, true);
    ```
  - and a unit-style check on the helper's edges, right after the header segments block:
    ```js
      const big = document.createElement("div");
      big.appendChild(progressSegmentsFor({ tabs: Array.from({ length: 30 }, (_, i) => ({ done: i < 12 })) }));
      T("thirty tabs become one continuous bar", big.querySelector(".segs").classList.contains("is-continuous"), true);
      T("filled to the done share", big.querySelector(".seg-fill").style.width, "40%");
      const none = progressSegmentsFor({ tabs: [] });
      T("an empty group has an empty bar, not no bar", [none.className, none.getAttribute("aria-label")],
        ["segs is-continuous", "0 of 0 done"]);
    ```
    where `progressSegmentsFor` is read from the page: add at the top of `run`, `const progressSegmentsFor = window.__tabbitProgressSegments;`.

- [ ] **Step 2: Run** — FAIL (`#m-progress` missing).

- [ ] **Step 3: Implement**
  - `modal/modal.html`: replace `<div class="m-bar"><div id="m-bar-fill" class="m-bar-fill"></div></div>` with `<div id="m-progress"></div>`.
  - `modal/modal.js`:
    ```js
    /** Past this many tabs, segments get too thin to read; the bar goes continuous. */
    const MAX_SEGMENTS = 24;

    /**
     * Progress as a row of segments, one per tab, filled for each done tab — a
     * departure board's carriages rather than a percentage. Past MAX_SEGMENTS
     * (or with no tabs) it is one continuous bar.
     * @param {{tabs: {done: boolean}[]}} group The group (only its tabs are read).
     * @returns {HTMLElement} The bar.
     */
    function progressSegments(group) {
      const total = group.tabs.length;
      const done = group.tabs.filter((t) => t.done).length;
      const bar = document.createElement("div");
      bar.className = "segs";
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `${done} of ${total} done`);
      if (total === 0 || total > MAX_SEGMENTS) {
        bar.classList.add("is-continuous");
        const fill = document.createElement("span");
        fill.className = "seg-fill";
        fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
        bar.appendChild(fill);
        return bar;
      }
      for (let i = 0; i < total; i++) {
        const seg = document.createElement("span");
        seg.className = "seg" + (i < done ? " is-done" : "");
        bar.appendChild(seg);
      }
      return bar;
    }
    // The harness checks the helper's edges directly.
    window.__tabbitProgressSegments = progressSegments;
    ```
    In `render`, replace the `m-bar-fill` width line with `document.getElementById("m-progress").replaceChildren(progressSegments(group));` (drop `donePct` if unused). In `boardPanel`, after `dep.append(tiles, flap);`: `const segs = progressSegments(g); segs.style.setProperty("--seg-color", GROUP_COLOR_HEX[g.color]); dep.appendChild(segs);`
  - `modal/modal.css`: replace the `.m-bar` and `.m-bar-fill` rules with:
    ```css
    /* Progress: one segment per tab, filled in the group's colour (header) or
       the column's (board, via --seg-color). */
    .segs { display: flex; gap: 3px; height: 6px; width: 100%; }
    .seg { flex: 1; border-radius: 1px; background: var(--bg-card); }
    .seg.is-done { background: var(--seg-color, var(--group-tint, var(--text-secondary))); }
    .segs.is-continuous { background: var(--bg-card); border-radius: 1px; overflow: hidden; }
    .seg-fill { display: block; height: 100%; background: var(--seg-color, var(--group-tint, var(--text-secondary))); transition: width 0.25s ease; }
    .board-panel-dep { flex-wrap: wrap; }
    .board-panel-dep .segs { flex-basis: 100%; height: 4px; }
    ```

- [ ] **Step 4: Run** — modal PASS (85 − 1 + 4 + 1 + 1 + 3 = 93).
- [ ] **Step 5: Commit** — `feat: segmented progress on the header and board columns`

---

### Task 3: Timetable density

**Files:** Modify `config/constants.js`, `modal/modal.js`, `modal/modal.css`, `test/flows.modal.js`, `test/harness.html` (seed already added in Task 1)

**Interfaces:** Produces `MODAL_TAB_STYLES = ["timetable", "thumb", "compact", "minimal"]`; default `modalTabStyle: "timetable"`; cards gain `.tab-no`, `.tab-saved`, `.tab-status` in that style; section bodies gain `.tt-head`.

- [ ] **Step 1: Failing tests** — at the end of the "first load flips" block (before the amber block) in `test/flows.modal.js`:
  ```js
    // --- timetable density ---------------------------------------------------------
    const styleIs = () => $("m-style-toggle").dataset.style;
    for (let i = 0; i < 4 && styleIs() !== "timetable"; i++) { $("m-style-toggle").click(); await wait(300); }
    T("the tab list can be a timetable", $("m-tabs").classList.contains("is-timetable"), true);
    T("with column heads", [...document.querySelectorAll("#m-tabs .tt-head span")].map((s) => s.textContent),
      ["No.", "Tab", "Saved", "Status"]);
    const firstRow = document.querySelector("#m-tabs .tab-section:not(.is-collapsed) .tab-card");
    T("rows are numbered", firstRow.querySelector(".tab-no").textContent, "01");
    T("the next tab is marked next", firstRow.querySelector(".tab-status").textContent, "Next");
    T("and says when it was saved", firstRow.querySelector(".tab-saved").textContent.endsWith("ago")
      || firstRow.querySelector(".tab-saved").textContent === "just now", true);
    T("it is still a card underneath: selecting opens the panel", (firstRow.click(), !!selectedOrNull()), true);
    $("m-drawer-close").click();
    await wait(200);
    for (let i = 0; i < 4 && styleIs() !== "thumb"; i++) { $("m-style-toggle").click(); await wait(300); }
    T("and thumbnails are still one click round", styleIs(), "thumb");
  ```
  with `const selectedOrNull = () => document.querySelector("#m-tabs .tab-card.is-selected");` declared beside it.

- [ ] **Step 2: Run** — FAIL (`is-timetable` false).

- [ ] **Step 3: Implement**
  - `config/constants.js`, after `PREVIEW_STYLES`:
    ```js
    /**
     * Group-page tab densities in cycle order. The popup keeps PREVIEW_STYLES;
     * the detail page adds the timetable — No. / tab / saved / status — first,
     * because it is the default and the board it belongs to.
     * @readonly
     * @type {string[]}
     */
    export const MODAL_TAB_STYLES = ["timetable", "thumb", "compact", "minimal"];
    ```
    and set `DEFAULT_SETTINGS.modalTabStyle` to `"timetable"` (update its comment).
  - `modal/modal.js`:
    - import `MODAL_TAB_STYLES`; in `cycleTabStyle` use it instead of `PREVIEW_STYLES`.
    - `STYLE_LABELS` gains `timetable: "Tab list: timetable — click for thumbnails",` and `minimal` now reads "… click for timetable".
    - in `render`, the tabs host class becomes:
      ```js
        const tabStyle = settings.modalTabStyle;
        tabsHost.className = "tabs-stack" +
          (tabStyle !== "thumb" ? " is-compact" : "") +
          (tabStyle === "minimal" ? " is-minimal" : "") +
          (tabStyle === "timetable" ? " is-timetable" : "");
      ```
      and remove the old `compactStyle` lines.
    - `renderTabSection` passes each tab's index: `tabs.forEach((tab, i) => body.appendChild(renderTabCard(group, tab, draggable, i)));` and, when `settings.modalTabStyle === "timetable"` and `tabs.length`, prepends a head row:
      ```js
        if (settings.modalTabStyle === "timetable" && tabs.length) {
          const head = document.createElement("div");
          head.className = "tt-head";
          head.innerHTML = "<span>No.</span><span>Tab</span><span>Saved</span><span>Status</span>";
          body.appendChild(head);
        }
      ```
    - `renderTabCard(group, tab, draggable, index = 0)`: when `style === "timetable"`:
      ```js
        if (style === "timetable") {
          const no = document.createElement("span");
          no.className = "tab-no mono";
          no.textContent = String(index + 1).padStart(2, "0");
          const saved = document.createElement("span");
          saved.className = "tab-saved mono";
          saved.textContent = relativeTime(tab.addedAt);
          const status = document.createElement("span");
          const next = nextUndoneTab(group);
          const word = tab.done ? "Done" : next && next.id === tab.id ? "Next" : "Queued";
          status.className = `tab-status is-${word.toLowerCase()}`;
          status.textContent = word;
          card.append(no, check, visual, body, saved, status, actions);
          return card;
        }
      ```
      placed just before the final `card.append(check, visual, body, actions);`. In the timetable the body's meta line shows the host and, if there is a note, its first line in quotes instead of the badge:
      ```js
        const noteLine = (tab.note ?? "").trim().split("\n")[0];
      ```
      and, in the non-minimal branch, when `style === "timetable"` use
      `` `<div class="tab-card-meta"><span class="tab-card-host">${escapeHtml(host)}</span>${noteLine ? `<span class="tab-card-noteline">“${escapeHtml(noteLine)}”</span>` : ""}</div>` `` for the meta row.
  - `modal/modal.css`:
    ```css
    /* --- Timetable density: No. | ✓ | icon | tab | saved | status | actions ---
       Same card, same behaviour (select, drag, reorder); laid out as a row of a
       departures timetable. */
    .tabs-stack.is-timetable .tab-section-body { display: flex; flex-direction: column; gap: 0; }
    .tt-head,
    .tabs-stack.is-timetable .tab-card {
      display: grid;
      grid-template-columns: 34px 24px 20px minmax(0, 1fr) 88px 72px auto;
      align-items: center; column-gap: var(--space-3);
    }
    .tt-head {
      height: 28px; padding: 0 var(--space-3);
      font-family: var(--font-mono); font-size: var(--text-2xs);
      letter-spacing: 0.12em; text-transform: uppercase; color: var(--text-tertiary);
      border-bottom: 0.5px solid var(--border);
    }
    /* No. and Tab head the first four columns between them. */
    .tt-head span:nth-child(2) { grid-column: 2 / 5; }
    .tabs-stack.is-timetable .tab-card {
      min-height: 50px; padding: 0 var(--space-3);
      border: 0; border-bottom: 0.5px solid var(--border); border-radius: 0;
      background: transparent;
    }
    .tabs-stack.is-timetable .tab-card:hover { background: var(--bg-surface); }
    .tabs-stack.is-timetable .tab-card.is-selected { background: var(--bg-hover); }
    .tab-no { font-size: var(--text-sm); color: var(--text-tertiary); }
    .tab-saved { font-size: var(--text-sm); color: var(--text-secondary); white-space: nowrap; }
    .tab-status {
      justify-self: start;
      font-family: var(--font-mono); font-size: var(--text-2xs); font-weight: 600;
      letter-spacing: 0.1em; text-transform: uppercase;
      padding: 3px 6px; border-radius: var(--radius-sm);
      background: var(--bg-card); color: var(--text-secondary);
    }
    .tab-status.is-next { background: var(--accent); color: var(--on-accent); }
    .tab-status.is-done { background: transparent; color: var(--status-ontime); }
    .tab-card-noteline { color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tabs-stack.is-timetable .tab-card.done .tab-card-title { color: var(--text-tertiary); text-decoration: line-through; }
    ```
    (The *Next* chip is amber on purpose: it is the action — Continue opens it.)
  - `test/harness.html`: the `modalTabStyle: "thumb"` seed from Task 1 keeps every card-specific assertion on cards.

- [ ] **Step 4: Run** — modal PASS (93 + 8 = 101); popup PASS 80.
- [ ] **Step 5: Commit** — `feat: timetable tab density, now the default`

---

### Task 4: Record it

- [ ] `docs/PLAN.md`: the detail-page description — header countdown and exact time on the right, segmented progress, timetable density first in the cycle (thumbnails kept); settings shape `modalTabStyle: "timetable" | "thumb" | "compact" | "minimal"`.
- [ ] `docs/CHANGELOG.md` **Changed**: the header, segmented progress, timetable density.
- [ ] Full run: node suites, both harness surfaces.
- [ ] **Commit** — `docs: record the departures group page`
