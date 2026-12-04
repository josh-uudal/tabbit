# Side panel

**Status:** approach and defaults agreed 2026-12-04; A1 + A2 and the overflow dropdown added; awaiting approval.
Mockups: `.superpowers/brainstorm/side-panel/mockups.html` (A, B, C) and
`compact-a.html` (A1, A2, A3). **Chosen: A1, icon rows, and A2, tight tree, as a second layout you can switch to.**

## Why

The owner likes how Page Sieve (their other extension) sits beside the page and
wants the same for Tabbit: an easier view of the groups that is always within
reach, instead of a popup that disappears when you click away. "Compact, with a
lot more icons/tabs" on screen was an explicit ask.

## Goals

- Tabbit can open in Chrome's own side panel (`chrome.sidePanel`), which stays
  open on the right while you switch tabs and browse.
- The panel shows every group at once, densely, in one of two layouts you
  switch between: **A1 icon rows** (default) or **A2 tight tree**.
- The popup stays exactly as it is and stays the default.

## Non-goals

- The popup's layouts (Board, Switcher) and densities don't come to the panel;
  the panel has only A1 and A2.
- No drag and drop between the page and the panel.
- No in-page docked panel like Page Sieve's (content script). Chrome's side
  panel works on every tab, including `chrome://` pages, with no injection.

## Anti-goals (a failure even if it works)

- The panel shows stale data: a group changed elsewhere (group page, a reminder,
  another window) and the panel didn't redraw.
- The panel closes itself after an action, like the popup does.
- The popup gets worse or behaves differently.

## Approaches considered

1. **Reuse the popup page in the panel (chosen).** The side panel loads
   `popup/popup.html` in a "panel" mode: A1 rows, live refresh, never closes
   itself. New group, settings and search come along unchanged. Cost: panel-only
   branches in `popup.js` (already ~1,640 lines).
2. **A separate side-panel page** with its own script reusing `lib/`. Cleaner on
   its own, but the New group screen would have to be copied or extracted first,
   and two copies drift.

Picked 1: less work, and the panel can never fall behind the popup.

## What the panel shows

Shared by both layouts:

- **Header, one slim row:** brand mark, clock, a search box ("Search tabs",
  Ctrl K, searching every saved tab), **+** (New group, accent), settings.
  The popup's View menu is not shown. Instead a two-icon toggle (icons / tree)
  sits next to settings and switches the layout; the choice is saved
  (`panelLayout: "icons" | "tree"`, default `"icons"`).
- **Sections:** *Departures* (groups with a deadline, soonest first) then
  *Collections*, same split and order as elsewhere; *Archived · N* in the footer
  (expands like the popup's archived section). Footer right: "N groups · M tabs".
- **Clicking a group name** opens its group page, as in the popup.
- Countdowns re-tick every second (the popup already does this).

### A1: icon rows

- **Each group is two lines:**
  - Line 1: colour bar on the left, name, done/total (`4/7`, or just the count
    for a collection), and on the right the compact board clock (Doto) with the
    status as a small coloured word under it (Delayed / Boarding / On time /
    idle). Status and clock come from `lib/departures.js`, as everywhere.
  - Line 2: one 16px site icon per tab, in saved order. Done tabs fade (~30%
    opacity), the next unfinished tab has an amber ring.
- **Overflow dropdown:** icons wrap to at most two rows. When there are more,
  the last slot is a `+N ▾` button. Clicking it drops down a box under the
  row, over the groups below, holding **all the hidden icons** in the same grid
  (same fade, ring, tooltip and click behaviour). The box is as wide as the
  row and scrolls past ~6 rows of icons. It closes on a second click, Esc, or a
  click outside; arrow keys move between its icons. Only one is open at a time.

  ```
  ▌History essay  1/23                 17:58
  ▌[W][W][G][G][▶][B][W][N][W][P][r][M][G]
  ▌[▶][B][W][N][W][P][r][M][G][W]  [+5 ▾]
   ┌──────────────────────────────────────┐
   │ [G][▶][B][W][N]                       │
   └──────────────────────────────────────┘
  ```
- **Hovering an icon** shows a tooltip: title, then host (and "next up" on the
  next tab). It must also show on keyboard focus.
- **Clicking an icon** reopens that tab, the same as clicking a tab in the popup.
- **Hovering a group** shows a **+** at the end of its icon row: adds the page
  you're on (existing `addCurrentTabToGroup`), disabled for pages that can't be
  saved.

### A2: tight tree

- **Each group is one 26px line:** open/closed chevron, colour square, name,
  done/total, compact clock coloured by status.
- **Open groups** list their tabs underneath, 22px a line: site icon, title,
  host on the right. Done tabs are struck through; the next one has an amber
  tint and a "Next" label.
- Groups show their first 6 tabs, then "+ N more", which lists the rest in
  place (it's a list already, so no dropdown here).
- Which groups are open is remembered (saved with the settings).
- **Hovering a tab** shows three small buttons: open, mark done, remove.
- **Hovering a group line** shows the same **+** (add the page you're on).
- The footer's right side reads "Collapse all".

## Panel mode behaviour

- **Live refresh:** in panel mode, listen to `chrome.storage.onChanged` for the
  groups and settings keys and redraw (debounced, keeping scroll position and
  any open `+N`).
- **Never closes itself:** every `window.close()` path (today `openGroupDetail`)
  is skipped in panel mode.
- **"Current tab"** means the active tab of the window the panel belongs to
  (`currentWindow: true`), not the last focused window.
- **New group** works as in the popup, inside the panel, then returns to the
  list.

## Turning it on

- **Setting** `toolbarAction: "popup" | "sidepanel"`, default `"popup"`, in
  `DEFAULT_SETTINGS`. Shown as a two-option control in a new *Toolbar button*
  card on the options page: "Open the popup" / "Open the side panel".
- **Applying it** (service worker, on install, on startup and when the setting
  changes): side panel → `chrome.action.setPopup({ popup: "" })` and
  `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`;
  popup → restore `popup/popup.html` and `openPanelOnActionClick: false`.
- **Always available:** a right-click menu item on the toolbar icon, "Open side
  panel" (`contextMenus`, `contexts: ["action"]`), and a keyboard shortcut
  command (suggested Alt+Shift+K; the user can change it in the browser), both
  calling `chrome.sidePanel.open({ windowId })`.
- **Manifest:** add `sidePanel` and `contextMenus` permissions, a
  `side_panel.default_path`, and the command.
- **Opera GX / no side panel:** feature-detect `chrome.sidePanel`. Without it the
  setting is hidden, the menu item and command aren't registered, and the
  toolbar button always opens the popup.

## Telling panel from popup (builder's call)

Preferred: `side_panel.default_path` = `popup/popup.html?surface=panel`, and
`popup.js` reads the flag. If Chrome doesn't keep the query string, fall back to
`chrome.extension.getViews({ type: "popup" })` not containing this window, or a
tiny `popup/panel.html` that sets the flag and loads the same script. Whatever
is chosen, put `data-surface="panel"` on `<body>` so CSS can style the panel
(full height, no fixed popup width).

## Constraints

- Departures look and tokens only (`config/tokens.css`); no new colours or sizes.
- No network requests; fonts stay self-hosted.
- Version is not bumped as part of this work; add user-facing lines under
  `## [Unreleased]` in `docs/CHANGELOG.md`.
- Existing harness (`test/harness.html`, `test/flows.popup.js`) keeps passing;
  add flows for panel mode (A1 render, refresh on storage change, no
  `window.close`).

## Left to the builder

- How the A1 renderer is split out inside `popup.js` (new functions next to
  `renderGroupList`; a new module is fine if it keeps `popup.js` from growing a
  lot).
- Exact debounce, tooltip markup, and the `+N` expand animation (or none).
- Whether search reuses the group page's Ctrl K search or a simpler filter.

## Calls made without asking (check these)

- Search in the panel header (it was in the A1 mockup, never discussed).
- Footer shows "N groups · M tabs".
- A1's overflow is a dropdown box over the groups below, not a push-down;
  A2 keeps "+ N more" in place.
- The layout toggle lives in the panel header, not on the options page.
- Keyboard shortcut suggested as Alt+Shift+K.
- Tooltips also show on keyboard focus, so the icons work without a mouse.
