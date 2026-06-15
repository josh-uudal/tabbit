# Changelog

All notable changes to this project are recorded here.
Format follows [Keep a Changelog](https://keepachangelog.com/); this project
uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Options page** (`options/` — html + css + js), opened from a gear in the
  popup header and wired into the manifest (`options_ui`). Holds: a **capture
  previews** toggle, **preview cache** size + **Clear now**, the modal **tab-list
  density** + **two-column** settings, **export / import** (moved here), and a
  **close-tab** button.
- **Preview density in the popup** — a header toggle cycles **thumbnails →
  compact → minimal**; both list and switcher honor it. Minimal shows favicon +
  title only, with the metadata in the row's tooltip. The toggle styling gets
  bolder as it gets more compact.
- **Tab-list density in the modal** — the middle column gets the same
  thumbnails → compact → minimal cycle plus an optional **two-column** layout,
  toggled from the column header.
- **Done dropdown** in the popup — completed tabs collapse into a "Done (N)"
  section, collapsed by default.
- **Switcher actions** — **Add current tab** to the selected group, a trailing
  **+** chip to create a group, and **pin / archive** in the panel header.
- **Add-by-URL fetches the page title** instead of storing the raw link.
- New settings: `previewStyle`, `capturePreviews`, `modalTabStyle`,
  `modalTwoColumn`.

### Changed
- **Switcher is the default popup view** (a saved "list" choice is respected).
- **Group controls** (pin / mark-all / sort) moved from the modal's Edit panel
  into the **middle-column toolbar beside the search box**.
- **Info** is the default left tab in the modal.
- **Export / import** moved from the popup header to the options page; the cache
  total now sits beside the settings gear.
- **Detail-pane title and URL truncate at 100 chars** (full value in tooltip).
- Layout polish: right column narrowed (420 → 360 px), roomier modal padding,
  the bottom dock restyled as an inset card, a more prominent done checkbox,
  more legible section counts, and single-row tab-card metadata.

### Fixed
- "Save changes" could stick on "Saved" after rapid clicks (the flash now
  records the true label once and restores reliably).
- Compact rows' borders vanished on hover (`--border` equals `--bg-card`); now
  use `--border-strong` / borderless rows.
- Two-column modal columns were unequal when a title was long — tracks are now
  `minmax(0, 1fr)` with `min-width: 0` cards.

### Planned
- Custom themed date/time picker
- Apply the themed stepper + vertical mode picker to the popup create form
- Browser verification pass (everything is currently `node --check`-clean only)


## [0.4.0] — Power features, detail-page redesign, polish

### Added
- **Tags** on groups — chip editor in the modal; filterable chip row in the popup.
- **Auto-archive** — groups that are overdue *and* fully done are archived by an
  hourly maintenance alarm (`tabbit-maintenance`) and on startup/install; the
  popup shows a collapsible **Archived** section with restore. New `archived` /
  `archivedAt` / `tags` fields (back-filled by `normalizeGroup`).
- **Export / import** all groups + settings as a JSON backup (`exportData` /
  `importData` in `lib/storage.js`; buttons in the popup header).
- **Switcher popup mode** — a second layout (horizontal group chips + a
  preview-tile grid with *Expand view*), toggled in the header and remembered;
  the popup widens to 560 px in this mode.
- **Save current window** — popup quick action that pre-checks every window tab.
- **Middle-column upgrades** in the modal: tab **search/filter**, **duplicate
  detection + merge** (with undo), collapsible **In progress / Done** sections,
  larger preview cards with **saved / last-opened** metadata and a note marker,
  a per-tab **open-in-new-tab** shortcut, and an inline **+ add tab** row.
- **Reminder calendar** — the schedule preview is now a month-grid calendar
  (today / past / reminder days / deadline) plus a list of **exact reminder
  date+times**. Reminder cap raised 5 → 10.
- **Live time-left countdown** in the dock — ticks every second, shows seconds
  inside the final hour, escalates tone (warning <24h, danger <1h), and shows the
  absolute deadline on hover.
- **Group identity in the browser tab** — the detail page sets its `document.title`
  and a color favicon from the group.
- **Tabbed left panel** (Edit / Info) replacing the scroll-stack of cards.
- **Themed number stepper** for reminders; vertical mode picker; safer layouts.
- **Undo toasts** for remove-tab and merge-duplicates; **two-step confirm** for
  delete-group.
- **Keyboard reordering** — the drag grip is a focusable button (↑/↓ to move).
- **`lib/format.js`** — shared `formatDate` / `relativeTime` / `hostOf` /
  `escapeHtml` / `safeHref`, de-duplicated from popup and modal.

### Changed
- **Previews are compressed** before storage: downscaled to ≤480 px and
  re-encoded to WebP (`compressPreview`), typically a 90 %+ size reduction. Cache
  cap lowered 40 MB → 20 MB.
- **Detail-page layout** rebuilt as a flex column so the dock sits flush at the
  bottom (no dead gap); dock is `sticky`, full-width, and edge-aligned.
- **Reminder schedule + stats** render lazily — only when the Info tab is visible
  — so toggling done/reorder no longer walks every preview in IndexedDB.
- Right column widened (360 → 420 px); detail-pane actions are now labelled
  buttons anchored to the bottom.

### Fixed
- Empty duplicate-banner / add-row no longer show as stray bars (`[hidden]` now
  beats their `display:flex`).
- `safeHref` blocks `javascript:` URLs in the detail-pane link.

### Removed
- Stale `docs/README.md` duplicate (root `README.md` is canonical).
- "Undone first" sort option (superseded by In progress / Done sections).


## [0.3.0] — Group-detail page

### Changed
- **Accent color**: cyan `#22D3EE` → indigo `#6366F1`. White text now sits on
  the accent. New `--accent-soft` token (20% alpha) for focus rings and the
  selected-tab tint.
- **Group detail moved out of the popup.** Clicking a group card now opens
  `modal/modal.html?groupId=…` in its own browser tab. The popup is no longer
  constrained by the 380 px popup window; the detail page can use the whole
  browser tab.
- **Popup-card click handoff**: popup sends `OPEN_GROUP_MODAL` to the service
  worker and closes itself; the worker opens the new tab.
- Popup card no longer expands inline. The card itself still shows pin,
  open-all, and the small preview strip.

### Added
- **`modal/` extension page** — the group-detail UI as its own page: HTML,
  CSS, and JS module.
- **3-column kanban layout**: Edit (left) | Tabs (middle) | Selected-tab
  detail (right). Stacks to a single column under 720 px viewports.
- **Left-column sub-cards** below the edit form:
  - **Reminder schedule** mini-timeline (dots at each `computeReminderTimes`
    result between now and the deadline).
  - **Stats** — created, tabs, done, with-notes, last-opened, cache used by
    this group's pinned previews.
  - **Controls** — pin/unpin toggle, mark-all-done bulk action, sort tabs
    (manual / newest / oldest / title / host / undone-first; display-only,
    storage order preserved).
  - **Add tab** — paste-a-URL quick add. URL validated; stored with the URL
    as title and a real `previewKey` so previews fill in on next visit.
- **Hover-preview**: mouseover a tab card previews it in the right pane;
  click locks it in; hover after that is ignored. Hover is suppressed while
  the note textarea has focus.
- **Auto-resizing note** in the detail pane.
- **Sticky bottom dock** with progress %, time-left % (tone-warning when
  <24h left, tone-danger when overdue), and Open all / Delete group buttons.
- **Mode tooltips** — `MODES[*].description` populates the `title` on each
  mode pill (popup and modal). A `?` hint badge appears next to the Mode
  label in the modal.
- **Custom checkbox** in `tokens.css` — rounded square, accent fill + white
  check on done, focus ring. Apply via `class="check"`. Used in the popup's
  tab picker and the modal's done checkboxes.
- **Done → move to bottom**: marking a tab done now splices it to the end of
  the list; its previous index is stashed in `SavedTab.preDoneIndex`.
  Unchecking restores it to that index (clamped).
- **Per-tab note** field (`SavedTab.note`).
- **`scrollbar-gutter: stable`** moved to a dedicated `.app` scroll container
  inside the popup, with the width locked on `<html>`; the popup window no
  longer reflows when the scrollbar appears.
- **Service-worker diagnostics**: `[Tabbit] service worker booted` on load,
  `[Tabbit] cached preview …` on each successful capture, `[Tabbit] capture
  failed at <stage>` with the error otherwise.

### Removed
- The inline expand of group cards in the popup (replaced by the modal page).
- `content/overlay.js` (an earlier iframe-overlay approach that was scrapped
  in favor of a real tab).
- The `scripting` permission and `web_accessible_resources` block in the
  manifest (no longer needed once the overlay was dropped).

### Fixed
- Previews now store a Blob (was a data URL), so screenshots render instead
  of always falling back to favicons.
- The "Select a tab" placeholder in the detail pane respected `[hidden]`
  only after `.detail-empty[hidden] { display: none; }` was added to beat
  the `display: flex` rule.


## [0.2.0] — Saved model + previews

### Changed
- **Every group is now "saved."** Creating a group snapshots its tabs and closes
  them; the group persists until manually deleted. Dropped the per-group
  live/saved choice entirely.
- Renamed the project to **Tabbit**.
- Flattened the layout (removed the `src/` wrapper); manifest paths updated.

### Added
- **Browse-time preview capture**: the service worker screenshots the active tab
  (debounced, JPEG) on tab switch, page load, and window focus.
- **Capped preview cache with pinning** (`lib/previews.js`): URL-keyed, ~40 MB
  cap, evicts oldest unpinned previews; a group's previews are pinned on creation.
- **Expandable group detail**: clicking a group reveals each tab (thumbnail,
  title, host, last-active, cache size) with per-tab open/remove, plus
  **Open all** and **Delete group**.
- Thumbnails in the collapsed preview strip (favicon fallback).
- `host_permissions: ["<all_urls>"]` for background screenshot capture.
- Visual fixes: `color-scheme: dark` (dark scrollbar + visible date-picker icon),
  explicit dark scrollbar styling.

### Removed
- `tabGroups` permission and native tab grouping.
- `TabGroup.persistence` and `TabGroup.nativeGroupId` fields; the persistence
  toggle in the create form.

## [0.1.0] — Foundation

### Added
- Manifest V3 with a module service worker
- Design system tokens (`tokens.css`) — cyan accent, near-black surfaces,
  Geist / Geist Mono, soft radii, roomy spacing
- Shared constants, data models with factory functions and JSDoc typedefs
- Storage layer over `chrome.storage.local`
- Reminder scheduling: time-curve math + alarm helpers
- IndexedDB preview cache with total-size tracking
- Service worker skeleton and the first popup UI (group list + create form)
- Project docs: `PLAN.md`, `README.md`, `ARCHITECTURE.md`, `CONVENTIONS.md`