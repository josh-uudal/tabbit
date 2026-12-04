# Side Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tabbit can open in Chrome's side panel, showing every group densely as A1 icon rows (default) or A2 tight tree, with an overflow dropdown for long icon rows, a header search, and a Toolbar button setting.

**Architecture:** The side panel loads `popup/popup.html?surface=panel`. `popup.js` reads the flag once (`SURFACE`), and in panel mode hands rendering of the main list to a new module `popup/panel.js` (A1, A2, dropdown, search), passing it the popup's existing actions. Panel mode also redraws on `chrome.storage.onChanged` and never calls `window.close()`. Pure logic (overflow maths, search filter, toolbar wiring) lives in `lib/sidepanel.js` and is node-tested. The service worker applies the `toolbarAction` setting and registers the right-click item and the shortcut.

**Tech Stack:** Plain ES modules, MV3, `chrome.sidePanel` (Chrome 116+). Tests: `node test/<name>.test.mjs`; browser flows via `python test/serve.py 8777` then `http://localhost:8777/test/harness.html?surface=<popup|modal|panel>&run=1` (the page title reads `PASS n · …` or `FAIL n · …`).

**Spec:** `docs/superpowers/specs/2026-12-04-side-panel-design.md`. Mockups: `.superpowers/brainstorm/side-panel/compact-a.html` (A1, A2).

## Global Constraints

- The popup (no `?surface=panel`) must look and behave exactly as today; `flows.popup.js` and `flows.modal.js` pass at the end of every task.
- Colours, fonts and sizes from `config/tokens.css` only; amber for actions, "next" and boarding only.
- Status, clocks and their colours come from `lib/departures.js` (`groupDeparture`, `visitStatus`, `paintDeparture`, `paintVisit`, `compareDepartures`); the panel never computes them.
- Markup is sentence case; uppercase only via CSS.
- JSDoc on every function, matching the existing files.
- New settings, with these exact keys and defaults in `DEFAULT_SETTINGS`: `toolbarAction: "popup"` (`"popup" | "sidepanel"`), `panelLayout: "icons"` (`"icons" | "tree"`), `panelOpenIds: []`.
- A1: 16px icons, 4px gap, at most **2** rows before the `+N ▾` button; dropdown scrolls past ~6 rows. A2: group lines 26px, tab lines 22px, first **6** tabs then "+ N more".
- Shortcut command name `open-side-panel`, suggested key `Alt+Shift+K`.
- No feature may break where `chrome.sidePanel` is missing (Opera GX): setting hidden, no menu item, no command handler, toolbar opens the popup.
- The working tree has unrelated uncommitted work: each commit adds only the files its task names.
- Version is not bumped; user-facing lines go under `## [Unreleased]` in `docs/CHANGELOG.md` (Task 7).

## Review Focus

1. **Panel open in two windows** — the hover **+** adds the page from the panel's own window, not whichever window was last focused. (Task 2: flow asserts `tabs.query` was called with `currentWindow: true`.)
2. **A group changes while its dropdown is open** (a tab removed elsewhere, or the group archived) — the redraw keeps the dropdown open if the group still overflows and closes it otherwise, with no error. (Task 4 flow.)
3. **Exactly two full rows of icons** — no `+N` button; one more tab shows `+2` (one slot gives way to the button). (Task 1 node test.)
4. **The user drags the side panel narrower or wider** — icons per row are recomputed and the overflow follows. (Task 3: flow resizes the surface and re-counts.)
5. **The current tab can't be saved** (`chrome://`, new tab page) — the hover **+** is disabled with a tooltip saying why, rather than silently doing nothing. (Task 3 flow.)

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `lib/sidepanel.js` | Create | Pure helpers: `iconsPerRow`, `iconOverflow`, `filterGroups`, `hasSidePanel`, `applyToolbarAction` |
| `test/sidepanel.test.mjs` | Create | Node tests for the above |
| `config/constants.js` | Modify | Three new settings |
| `popup/popup.js` | Modify | `SURFACE` flag, panel branch in `renderMain`, storage refresh, no-close, `currentWindow` |
| `popup/panel.js` | Create | A1 rows, overflow dropdown, A2 tree, layout toggle, search |
| `popup/panel.css` | Create | Panel styles, all under `body[data-surface="panel"]` |
| `popup/popup.html` | Modify | Link `panel.css`; panel header controls (hidden outside the panel) |
| `test/mock-chrome.js` | Modify | `storage.onChanged` fires on writes; `sidePanel`, `action`, `contextMenus` stubs |
| `test/harness.html` | Modify | `?surface=panel` mounts the popup and runs `flows.panel.js` |
| `test/flows.panel.js` | Create | Panel browser flows |
| `manifest.json` | Modify | `sidePanel` + `contextMenus` permissions, `side_panel`, `commands` |
| `background/service-worker.js` | Modify | Apply `toolbarAction`, right-click item, shortcut |
| `options/options.html`, `options/options.js`, `options/options.css` | Modify | *Toolbar button* card |
| `docs/CHANGELOG.md`, `README.md`, `docs/ARCHITECTURE.md` | Modify | Record it |

---

### Task 1: Pure helpers and settings

**Files:** Create `lib/sidepanel.js`, `test/sidepanel.test.mjs`; modify `config/constants.js`

**Interfaces:**
- Produces:
  - `iconsPerRow(width: number, icon = 16, gap = 4) → number` — at least 1.
  - `iconOverflow(count: number, perRow: number, maxRows = 2) → { visible: number, hidden: number }` — if `count <= perRow*maxRows` all visible; else `visible = perRow*maxRows - 1`, `hidden = count - visible`.
  - `filterGroups(groups: TabGroup[], query: string) → TabGroup[]` — case-insensitive match of the trimmed query against tab `title` and `url`; returns shallow copies of groups holding only matching tabs, plus groups whose **name** matches (with all their tabs); empty/blank query returns `groups` unchanged; groups with nothing matching are dropped.
  - `hasSidePanel(api) → boolean` — `typeof api?.sidePanel?.setPanelBehavior === "function"`.
  - `applyToolbarAction(api, mode: "popup"|"sidepanel") → Promise<void>` — no-op unless `hasSidePanel(api)`; `"sidepanel"`: `api.action.setPopup({ popup: "" })` then `api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`; anything else: `setPopup({ popup: "popup/popup.html" })` then `openPanelOnActionClick: false`.
  - `DEFAULT_SETTINGS.toolbarAction`, `.panelLayout`, `.panelOpenIds` (values in Global Constraints).

- [ ] **Step 1: Write the failing tests** in `test/sidepanel.test.mjs`, same `check` style as `test/departures.test.mjs`:

```js
const { iconsPerRow, iconOverflow, filterGroups, hasSidePanel, applyToolbarAction } = await import("../lib/sidepanel.js");
check("316px row fits 16 icons", iconsPerRow(316), 16);   // floor((316+4)/(16+4))
check("never zero per row", iconsPerRow(5), 1);
check("two full rows: no overflow", iconOverflow(30, 15), { visible: 30, hidden: 0 });
check("one more: button takes a slot", iconOverflow(31, 15), { visible: 29, hidden: 2 });
check("one row allowed", iconOverflow(20, 15, 1), { visible: 14, hidden: 6 });
const G = [{ name: "Bio", tabs: [{ title: "Calvin cycle", url: "https://k.org/c" }, { title: "Lab", url: "https://w.org/lab" }] },
           { name: "Trip", tabs: [{ title: "Flights", url: "https://g.com/f" }] }];
check("blank query keeps all", filterGroups(G, "  "), G);
check("title match keeps only that tab", filterGroups(G, "calvin").map((g) => [g.name, g.tabs.length]), [["Bio", 1]]);
check("url match", filterGroups(G, "g.com").map((g) => g.name), ["Trip"]);
check("group name match keeps every tab", filterGroups(G, "bio")[0].tabs.length, 2);
check("does not mutate", G[0].tabs.length, 2);
check("no sidePanel → false", hasSidePanel({}), false);
const calls = []; const api = { action: { setPopup: (o) => calls.push(["popup", o.popup]) },
  sidePanel: { setPanelBehavior: (o) => calls.push(["behavior", o.openPanelOnActionClick]) } };
await applyToolbarAction(api, "sidepanel");
await applyToolbarAction(api, "popup");
check("toolbar wiring", calls, [["popup", ""], ["behavior", true], ["popup", "popup/popup.html"], ["behavior", false]]);
await applyToolbarAction({ action: api.action }, "sidepanel");
check("no-op without sidePanel", calls.length, 4);
```

- [ ] **Step 2:** Run `node test/sidepanel.test.mjs` — expect it to throw (module missing).
- [ ] **Step 3:** Implement `lib/sidepanel.js` with the signatures above (no `chrome` global, no DOM) and add the three settings to `DEFAULT_SETTINGS` with a comment each, in the style of the existing entries.
- [ ] **Step 4:** Run `node test/sidepanel.test.mjs` and every other `node test/*.test.mjs` — all `ok`, no `FAIL`.
- [ ] **Step 5:** Commit `lib/sidepanel.js test/sidepanel.test.mjs config/constants.js` — "Add side panel helpers and settings".

---

### Task 2: Panel mode in the popup, and a harness for it

**Files:** Modify `popup/popup.js`, `popup/popup.html`, `test/mock-chrome.js`, `test/harness.html`; create `popup/panel.js` (stub), `popup/panel.css` (stub), `test/flows.panel.js`

**Interfaces:**
- Consumes: Task 1 settings.
- Produces:
  - In `popup.js`: `const SURFACE = new URLSearchParams(location.search).get("surface") === "panel" ? "panel" : "popup";` set at module top; `document.body.dataset.surface = SURFACE` in `init()`.
  - `popup/panel.js` exports `renderPanel(shown: TabGroup[], ctx: PanelContext) → void` (stub renders nothing yet) where
    `PanelContext = { settings, openTab(group, tab), openGroup(groupId), addCurrentTab(group), toggleDone(group, tab, done), removeTab(groupId, tabId), saveSettings(patch) }` — each wired to the existing popup functions `openSwitcherTab`, `openGroupDetail`, `addCurrentTabToGroup`, `toggleTabDone`, `removeTabFromGroup`, `updateSettings`.
  - Mock: `chrome.storage.onChanged.addListener(fn)` stores listeners; `local.set` calls each with `(changes, "local")` where `changes[key] = { newValue }`. Stubs: `chrome.sidePanel = { open, setPanelBehavior, setOptions }`, `chrome.action = { setPopup }`, `chrome.contextMenus = { create, removeAll, onClicked: { addListener() {} } }`, each logging to `_log`.
  - Harness: `?surface=panel` mounts `popup` and imports `flows.panel.js`.

- [ ] **Step 1: Write `test/flows.panel.js`** (same `run(chrome)` / `T` shape as `flows.popup.js`) with:
  - `T("the body says panel", document.body.dataset.surface, "panel")`
  - `T("no View menu in the panel", getComputedStyle($("view-btn")).display, "none")`
  - after `await chrome.storage.local.set({ groups: [...chrome._local.groups, NEW_GROUP] })` and a 400ms wait: `T("a change elsewhere redraws the panel", !!document.querySelector('[data-group-id="g-new"]'), true)`
  - after clicking a group's name: `T("opening a group does not close the panel", window.__closed ?? false, false)` (the flow sets `window.close = () => { window.__closed = true; }` first)
  - after triggering add-current-tab on a group: `T("+ reads the panel's own window", chrome._log.some((l) => l.api === "tabs.query" && l.q?.currentWindow === true), true)` (make the mock's `tabs.query` log its query if it doesn't).
  - click `#new-group-btn` → `T("new group works in the panel", $("view-create").hidden, false)`; click `#back-btn` → main view shown again.
  - And in `flows.popup.js`: `T("the popup is still the popup", document.body.dataset.surface, "popup")`.
- [ ] **Step 2:** Open `harness.html?surface=panel&run=1` — expect FAIL (or the thrown-run line).
- [ ] **Step 3: Implement.** In `popup.js`: the `SURFACE` flag; `renderMain` calls `renderPanel(shown, ctx)` instead of `renderGroupList`/`renderSwitcher` when `SURFACE === "panel"`; in panel mode register one `chrome.storage.onChanged` listener that, for the groups or settings key, re-reads settings and calls `rerender()` debounced at 150ms; `openGroupDetail` skips `window.close()` in panel mode; `addCurrentTabToGroup` queries `{ active: true, currentWindow: true }` in panel mode (popup keeps `lastFocusedWindow`). `popup.html` links `panel.css` after `popup.css`. `panel.css` hides `#view-btn`'s wrapper under `body[data-surface="panel"]`, and lets `.app` fill the panel height (no popup width).
- [ ] **Step 4:** Both harness surfaces `popup` and `panel` read `PASS`; `modal` still `PASS`.
- [ ] **Step 5:** Commit the Task 2 files — "Run the popup in a side panel mode".

---

### Task 3: A1 icon rows

**Files:** Modify `popup/panel.js`, `popup/panel.css`, `test/flows.panel.js`

**Interfaces:**
- Consumes: `PanelContext`; `iconsPerRow`, `iconOverflow` (Task 1); `paintDeparture`, `paintVisit`, `compareDepartures` from `lib/departures.js`; `nextUndoneTab` from `lib/storage.js`; `isSaveableUrl` (wherever the popup imports it from).
- Produces DOM other tasks and flows rely on: `#groups > .pn-sec` headings ("Departures" / "Collections"); `.pn-group[data-group-id]` with `.pn-name` (button), `.pn-count`, `.pn-clock`, `.pn-icons`; each icon `button.pn-icon[data-tab-id]` with classes `is-done` / `is-next`; `.pn-add` (hover **+**); footer `.pn-foot` with `Archived · N` (reusing the popup's archived section) and `N groups · M tabs`.

- [ ] **Step 1: Flows** (seed a 40-tab group by writing storage, as in Task 2):
  - `T("sections in order", [...document.querySelectorAll(".pn-sec")].map((h) => h.textContent), ["Departures", "Collections"])`
  - `T("one icon per tab for a short group", rowOf("g-alpha").querySelectorAll(".pn-icon").length, 2)`
  - `T("done tab is faded", rowOf("g-alpha").querySelector('[data-tab-id="t2"]').classList.contains("is-done"), true)`
  - `T("next tab is ringed", rowOf("g-alpha").querySelector('[data-tab-id="t1"]').classList.contains("is-next"), true)`
  - `T("icons have the title as their name", rowOf("g-alpha").querySelector(".pn-icon").getAttribute("aria-label"), "Chapter one, example.com")`
  - `T("clicking an icon opens the tab", (click icon; chrome._tabs.some((t) => t.url === "https://example.com/one")), true)`
  - `T("long group stops at two rows", rowsOfIcons(rowOf("g-big")), 2)` where `rowsOfIcons` counts distinct `offsetTop`s of `.pn-icon` + `.pn-more`
  - Review Focus 4: set `#surface` width to 220px, wait a frame, `T("narrower panel, fewer per row", perRowNow < perRowBefore, true)` and still 2 rows.
  - Review Focus 5: with the mock's active tab on `chrome://settings/`, `T("+ is disabled on unsaveable pages", rowOf("g-alpha").querySelector(".pn-add").disabled, true)` and its `title` is `"This page can't be saved"`.
  - `T("footer counts", document.querySelector(".pn-foot-count").textContent, `${n} groups · ${m} tabs`)` with `n`/`m` computed from the non-archived groups in `chrome._local.groups` at that point.
- [ ] **Step 2:** Run the panel harness — expect FAIL.
- [ ] **Step 3: Implement `renderIconRows(shown, ctx)`** in `panel.js` (called by `renderPanel` when `ctx.settings.panelLayout !== "tree"`), matching the A1 mockup: two lines per group (name/count/clock, then icons), sections split and sorted as `renderGroupList` does. Icons use the tab's `favIconUrl`, falling back to the host's first letter on the group colour. Tooltip: `title` attribute is enough for mouse; also show the same text in a positioned tip on `:focus-visible` (CSS only). Overflow: measure `.pn-icons` width once per render and on a `ResizeObserver` (debounced to one frame), compute `iconOverflow`, render `visible` icons and, if `hidden > 0`, a `button.pn-more` reading `+N` with a down-chevron (dropdown comes in Task 4; the button does nothing yet). The **+** checks the active tab of the current window on hover/focus and sets `disabled` + title for unsaveable URLs.
- [ ] **Step 4:** Panel, popup and modal harness all `PASS`. Eyeball the panel at 340px against `compact-a.html` A1.
- [ ] **Step 5:** Commit — "Panel: A1 icon rows".

---

### Task 4: A1 overflow dropdown

**Files:** Modify `popup/panel.js`, `popup/panel.css`, `test/flows.panel.js`

**Interfaces:**
- Consumes: Task 3's `.pn-more`, `.pn-icon` markup and icon-building function.
- Produces: `.pn-drop[data-group-id]` (`role="group"`, labelled "More tabs in <group>") holding the hidden tabs as `.pn-icon`s; `.pn-more[aria-expanded]`. Module state `openDropId: string|null`, kept across redraws.

- [ ] **Step 1: Flows** (on `g-big`):
  - click `.pn-more` → `T("dropdown opens", !!document.querySelector('.pn-drop[data-group-id="g-big"]'), true)`, `T("it holds every hidden tab", drop.querySelectorAll(".pn-icon").length, hiddenCount)`, `T("button says expanded", more.getAttribute("aria-expanded"), "true")`
  - `T("it overlays, the next group does not move", nextGroupTopAfter, nextGroupTopBefore)`
  - Esc → closed; click outside → closed; second click on `.pn-more` → closed; opening another group's dropdown closes the first.
  - ArrowRight from the first dropdown icon focuses the second.
  - Review Focus 2: with it open, remove 1 tab from `g-big` via storage → still open and one icon fewer; then archive `g-big` via storage → `T("dropdown gone with its group", document.querySelector(".pn-drop"), null)` and no thrown run.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3: Implement** per the spec's "Overflow dropdown": absolutely positioned under the icon rows, same width, `max-height` of 6 icon rows with `overflow-y: auto`, `z-index` above following groups; same icon builder as the rows; one listener each for Esc and outside `pointerdown`, added when open and removed when closed; arrow keys move focus within the dropdown's icons (left/right by one, up/down by a row). After any redraw, reopen `openDropId` if that group still has `hidden > 0`, else clear it.
- [ ] **Step 4:** All harness surfaces `PASS`.
- [ ] **Step 5:** Commit — "Panel: overflow dropdown for long icon rows".

---

### Task 5: A2 tight tree and the layout toggle

**Files:** Modify `popup/panel.js`, `popup/panel.css`, `popup/popup.html`, `test/flows.panel.js`

**Interfaces:**
- Consumes: `PanelContext` (`saveSettings` persists `panelLayout` and `panelOpenIds`).
- Produces: header toggle `#panel-layout` with two buttons `[data-panel-layout="icons"|"tree"]` (`aria-pressed`), present in `popup.html` but `hidden` unless `data-surface="panel"`; tree markup `.pt-group[data-group-id][aria-expanded]` (button) and `.pt-tab[data-tab-id]` rows with `.pt-acts` (open, done, remove buttons); `.pt-more` ("+ N more"); footer "Collapse all" button `.pt-collapse`.

- [ ] **Step 1: Flows:**
  - click `[data-panel-layout="tree"]` → `T("tree shows", !!document.querySelector(".pt-group"), true)` and `T("choice is saved", chrome._local.settings.panelLayout, "tree")`
  - `T("groups start closed", document.querySelectorAll(".pt-tab").length, 0)`; click `g-alpha` line → 2 `.pt-tab`s and `chrome._local.settings.panelOpenIds` is `["g-alpha"]`
  - `T("done tab struck through", getComputedStyle(doneTitle).textDecorationLine, "line-through")`
  - `g-big` open → `T("first six, then more", [tabs.length, more.textContent], [6, "+ 34 more"])`; click it → all 40 listed
  - hover actions: done button flips `done` in storage; remove button removes the tab (and the popup's undo toast appears, as in the popup)
  - "Collapse all" → `panelOpenIds` is `[]`
  - switch back to icons → `.pn-group` present, setting `"icons"`
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3: Implement `renderTree(shown, ctx)`** matching the A2 mockup and spec section "A2: tight tree"; the toggle sits next to settings and repaints without a reload; "+ N more" state is per render only (not saved); the hover **+** on a group line reuses Task 3's add button logic.
- [ ] **Step 4:** All harness surfaces `PASS`.
- [ ] **Step 5:** Commit — "Panel: tree layout and layout toggle".

---

### Task 6: Header search

**Files:** Modify `popup/panel.js`, `popup/panel.css`, `popup/popup.html`, `test/flows.panel.js`

**Interfaces:**
- Consumes: `filterGroups` (Task 1).
- Produces: `#panel-search` input (hidden outside the panel), placeholder "Search tabs", with a `Ctrl K` hint; module state `query`, kept across redraws.

- [ ] **Step 1: Flows:** type "chapter one" → only `g-alpha` shows, with 1 icon (A1) / 1 tab row, open, in A2; Ctrl+K anywhere focuses the input; Esc in the input clears it and all groups return; a storage-driven redraw while a query is set keeps the query and the filtered result; no match → a single line "No tabs match".
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3: Implement:** filter `shown` through `filterGroups(shown, query)` before either renderer; in A2 a non-empty query shows every matching group open without changing `panelOpenIds`; `input` events re-render at most once per frame.
- [ ] **Step 4:** All harness surfaces `PASS`.
- [ ] **Step 5:** Commit — "Panel: search".

---

### Task 7: Turning it on, and the docs

**Files:** Modify `manifest.json`, `background/service-worker.js`, `options/options.html`, `options/options.js`, `options/options.css`, `docs/CHANGELOG.md`, `README.md`, `docs/ARCHITECTURE.md`

**Interfaces:**
- Consumes: `hasSidePanel`, `applyToolbarAction` (Task 1); `toolbarAction` setting.
- Produces: manifest `"side_panel": { "default_path": "popup/popup.html?surface=panel" }`; permissions `+ "sidePanel", "contextMenus"`; `"commands": { "open-side-panel": { "suggested_key": { "default": "Alt+Shift+K" }, "description": "Open Tabbit in the side panel" } }`; context menu item id `open-side-panel`, title "Open side panel", `contexts: ["action"]`.

- [ ] **Step 1:** Check the query string survives: load the unpacked extension in Chrome, open the panel via the right-click item (after Step 3), and confirm `document.body.dataset.surface === "panel"` in the panel's DevTools. **If it doesn't**, switch to the spec's fallback: add `popup/panel.html` as a copy of `popup.html` whose only difference is `<body data-surface="panel">`, set `default_path` to it, and make `SURFACE` read `document.body.dataset.surface` first. Note which one was used in `docs/ARCHITECTURE.md`.
- [ ] **Step 2: Service worker:** a function `syncToolbarAction()` that reads settings and calls `applyToolbarAction(chrome, settings.toolbarAction)`, then (only when `hasSidePanel(chrome)`) `contextMenus.removeAll()` and creates the item. Call it from `handleInstalled`, `onStartup`, and a `storage.onChanged` listener when the settings key's `toolbarAction` changed. `contextMenus.onClicked` and `commands.onCommand` for `open-side-panel` call `chrome.sidePanel.open({ windowId: tab.windowId })` (for the command, the active tab of the focused window). Register these listeners only when `hasSidePanel(chrome)`.
- [ ] **Step 3: Options:** a *Toolbar button* card before *Previews*, with a two-option control "Open the popup" / "Open the side panel" bound to `toolbarAction` via `updateSettings`, the hint "You can also right-click the Tabbit icon and choose Open side panel.", and the whole card `hidden` when `!hasSidePanel(chrome)`.
- [ ] **Step 4: Manual check in Chrome** (no harness for the worker or options): toggle the setting both ways and click the toolbar icon each time; right-click item; Alt+Shift+K; panel stays open across tab switches; edit a group on its group page and see the panel update. Then run every node test and all three harness surfaces — all pass.
- [ ] **Step 5: Docs:** under `## [Unreleased]` in `docs/CHANGELOG.md`, `### Added`: "Open Tabbit in the browser's side panel, next to the page you're on: set *Toolbar button* in Settings, or right-click the Tabbit icon. Shows every group as a row of tab icons, or as a compact tree." and "Search all saved tabs from the side panel." README *Features* gets a **Side panel** bullet; ARCHITECTURE notes the `surface=panel` mode and `popup/panel.js`.
- [ ] **Step 6:** Commit the Task 7 files — "Open Tabbit in the side panel from the toolbar, menu or shortcut".
