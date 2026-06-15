# Tabbit — Project Plan & Spec

This document captures every design and architecture decision so far. It's the
single source of truth for the project. Update it as decisions change.

## What this is

A Chromium browser extension (Chrome, Brave, Opera GX) for **saving groups of
tabs** with color coding, deadlines, smart reminders, and previews. Built as a
learning project for web development and the WebExtensions APIs.

Target: **Manifest V3**. Current version: **0.4.0**.

---

## Design system (locked)

| Decision | Value |
|---|---|
| Personality | Sleek & technical (developer-tool feel) |
| Accent color | Indigo `#6366F1` (white text sits on top of it) |
| UI font | Geist |
| Data font | Geist Mono — used for all numbers, dates, URLs, cache sizes |
| Surfaces | Near-black, layered: base `#0D0D0D` → surface `#161618` → card `#1E1E22` |
| Corners | Soft rounded (large radius on outer containers) |
| Borders | Hairline (0.5px), subtle dividers rather than heavy boxes |
| Spacing | Roomy & breathable |
| Icons | Thin line-style |
| Native controls | `color-scheme: dark` so the scrollbar and date picker render dark |
| Checkbox | Custom rounded square (`input[type=checkbox].check`) — accent fill + white check on done; lives in `tokens.css` |

All color tokens live in `config/tokens.css` and `config/constants.js`.

### Tab group colors

Six colors used as visual labels: `blue #3B82F6` · `red #EF4444` ·
`yellow #F59E0B` · `green #10B981` · `pink #EC4899` · `purple #8B5CF6`.
(Indigo is reserved for the UI accent. Group-purple is a warmer, distinct
hue and is offered as a label.)

---

## Behavior decisions (locked)

### 1. Persistence — every group is "saved"

There is no live/saved choice. Creating a group **snapshots its tabs**
(url, title, favicon, preview key) and **closes them** to free memory. The group
persists until the user deletes it; nothing is ever auto-removed.

> History: v0.1 offered a per-group live/saved choice with native Chrome tab
> grouping. v0.2 dropped "live" entirely — Tabbit is now a pure save-and-restore
> manager, so the `tabGroups` permission and `nativeGroupId` field were removed.

### 2. Adding tabs

Manually — the user picks from their currently open tabs. (Auto-suggest by
domain is a possible later enhancement.)

### 3. Opening a group

Clicking a group in the popup **opens the group-detail page in a new browser
tab** (`modal/modal.html?groupId=…`). The popup itself stays a quick list:
group cards with pin, open-all, and the small preview strip.

The detail page opens in its own tab and sets that tab's **title + favicon**
from the group. It's a **3-column layout**:

- **Left** — a **tabbed panel**:
  - *Edit* — name / color / deadline / reminders (themed stepper, 0–10) / mode
    (vertical picker) / tags, and **Save changes**.
  - *Info* — the **reminder calendar** + exact reminder times, and **stats**
    (created, tabs, done, with-notes, last-opened, cache). Info is the default
    tab; the panel renders lazily (only when visible) to avoid scanning the
    preview cache on every action.
- **Middle** — the tab list. A toolbar holds the **search/filter** box beside the
  **group controls** (pin, mark-all-done, sort); the column header carries a
  **density** toggle (thumbnails → compact → minimal), an optional **two-column**
  layout toggle, and a **+ add-tab** row. The list splits into collapsible
  **In progress** / **Done** sections. Each card: preview/favicon, title, host,
  *saved / last-opened* metadata, note marker, done checkbox,
  **open-in-new-tab** shortcut, and a drag grip (drag **or** ↑/↓ to reorder,
  in-progress + manual order only). Duplicate URLs surface a **merge** banner
  (undoable). Hovering a card previews it on the right; clicking locks it.
- **Right** — the selected (or hovered) tab's detail: big preview, clickable
  (scheme-checked) URL, **auto-resizing note**, meta, and labelled **Open /
  Remove** actions anchored to the bottom (remove is undoable). The title and URL
  are truncated to 100 characters (the full value stays in the tooltip / link).

A **sticky bottom dock** spans the page: progress %, a **live time-left
countdown** (seconds inside the final hour; tone escalates), **Open all**, and a
**two-step confirm Delete group**.

Destructive actions are guarded: delete-group is two-step; remove-tab and
merge-duplicates show an **undo toast**.

History: v0.2 expanded each group inline inside the popup; v0.3 moved the
detail to its own tab; v0.4 reorganized the left column into Edit/Info tabs and
added the middle-column sections, search, dup-merge, and reorder upgrades.

### 4. Reminders

The user sets **how many** reminders fire (N, capped at 10). The selected
**mode** controls **when** they land between creation and the deadline:

```
reminderTime[i] = now + timeLeft * (i / (N + 1)) ^ p     for i = 1..N
```

| Mode | Exponent `p` | Effect |
|---|---|---|
| Quick | 2 | Reminders cluster early |
| Consistency | 1 | Reminders spread evenly |
| Procrastinator | 0.5 | Reminders cluster near the deadline |

Reminder times in the past are skipped. Each reminder is a `chrome.alarms`
alarm named `reminder-{groupId}-{i}`. The Info tab renders a **month-grid
calendar** marking reminder days and the deadline, followed by the **exact
date+time** of each reminder, so the mode choice is visible at a glance.

Each mode button in the UI carries a `title` tooltip describing when reminders
will fire (`MODES[*].description` in `config/constants.js`).

### 5. Previews — captured as you browse

The service worker screenshots the active tab (debounced) on tab switch, page
load, and window focus. Before storage each capture is **downscaled to ≤480 px
and re-encoded to WebP** (`compressPreview`, via `OffscreenCanvas`) — typically a
90 %+ size reduction — then cached in IndexedDB keyed by URL. So by the time a
group is saved, recently-viewed tabs already have thumbnails; anything missing
falls back to its favicon. The cache is **size-capped (~20 MB)**: when it
overflows, the oldest **unpinned** previews are evicted. A group's previews are
**pinned** on creation so they survive, and unpinned when the group or tab is
removed (deferred during an undo window).

Capture can be turned **off** in the options page (`capturePreviews: false`) to
save storage; the UI then falls back to favicon + title everywhere. A
**Clear now** action wipes the IndexedDB cache on demand.

### 6. Tags, archiving, backup, and popup views

- **Tags** — free-form labels on a group (`TabGroup.tags`), edited in the modal
  and used as a filter row in the popup.
- **Auto-archive** — a background maintenance alarm (hourly + on startup/install)
  archives any group that is **overdue *and* fully done** (`isAutoArchivable`),
  clearing its reminders. Archived groups drop out of the main list into a
  collapsible **Archived** section and can be restored.
- **Export / import** — all groups + settings serialize to a JSON backup
  (`exportData` / `importData`); preview blobs are excluded and regenerate on
  next visit. Import merges by id (imported wins) unless `replace` is set. The
  buttons live in the **options page**.
- **Popup views** — a **list** layout and a **switcher** layout (group chips +
  preview-tile grid), toggled in the header and remembered in `localStorage`.
  **Switcher is the default.** Both layouts honor a **preview density** setting
  (thumbnails → compact → minimal, cycled from the header). Completed tabs
  collapse into a **Done** dropdown. The switcher panel can **add the current
  browser tab**, create a new group (trailing **+** chip), and **pin / archive**
  the selected group.

### 7. Settings & the options page

`options.html` (opened from a gear in the popup header, `options_ui` in the
manifest) holds the user-configurable settings: default mode + reminder count,
the **preview-capture** toggle and **Clear cache** action, the modal
**tab-list density** + **two-column** layout, and **export / import**.

UI preferences (active left tab, popup view, collapsed sections, the Done
dropdown's open state) persist in `localStorage`; they're cosmetic, so they don't
belong in `chrome.storage`. Behavior settings (default mode + count, preview
capture, preview/tab densities) live in `chrome.storage.local` via `Settings`.

---

## Data model

See `lib/models.js` for the factory functions and JSDoc typedefs.

```
Settings {
  defaultMode: "consistency" | "procrastinator" | "quick"
  defaultReminderCount: number
  previewStyle: "thumb" | "compact" | "minimal"      // popup preview density
  capturePreviews: boolean                            // screenshot tabs as you browse
  modalTabStyle: "thumb" | "compact" | "minimal"      // modal tab-list density
  modalTwoColumn: boolean                             // two-per-row modal cards
}

TabGroup {
  id: string                       // uuid
  name: string
  color: string                    // one of the 6 group color keys
  createdAt: number                // epoch ms
  deadline: number | null          // epoch ms
  reminderMode: string             // snapshot of mode at creation
  reminderCount: number            // how many reminders
  tabs: SavedTab[]                 // snapshot — always present
  pinned: boolean                  // sorts to the top
  lastOpenedAt: number | null      // epoch ms, last time any tab was reopened
  tags: string[]                   // free-form labels for filtering
  archived: boolean                // archived groups drop out of the main list
  archivedAt: number | null        // epoch ms the group was archived
}

SavedTab {
  id: string                       // uuid (stable across reopen)
  url: string
  title: string
  favIconUrl: string
  previewKey: string | null        // preview cache key (URL without #fragment)
  addedAt: number                  // epoch ms, when added to the group
  done: boolean                    // read/done checkbox
  lastOpenedAt: number | null      // epoch ms, last reopened from Tabbit
  note: string                     // free-text note shown in the detail pane
  preDoneIndex: number | null      // original index before move-to-bottom on done
}
```

**Done behavior.** When a tab is marked done it moves to the bottom of the
list; its previous index is stashed in `preDoneIndex`. Unchecking restores
the tab to that index (clamped to current length).

`lib/storage.js` normalizes every group read, filling in `pinned`,
`lastOpenedAt`, `tags`, `archived`, `archivedAt`, `note`, and `preDoneIndex`
for older saved groups that predate those fields.

---

## Storage strategy

- **`chrome.storage.local`** — settings and the array of groups (small JSON).
  Handled by `lib/storage.js`.
- **IndexedDB** (`tabbit-previews`) — tab preview screenshots (large binary),
  compressed to small WebP thumbnails. Handled by `lib/previews.js`. Size-capped
  (~20 MB) with pinning; the "total cached MB" figure in the UI is the sum of all
  stored preview sizes.
- **`localStorage`** — cosmetic UI preferences only (active left tab, popup view
  mode, collapsed sections). Never domain data.

---

## Project structure

```
tabbit/
├── manifest.json
├── README.md
├── config/
│   ├── tokens.css           Design system as CSS variables
│   └── constants.js         Modes, colors, defaults (JS)
├── lib/
│   ├── models.js            Data shapes + factory functions
│   ├── storage.js           chrome.storage.local CRUD + export/import + archive
│   ├── reminders.js         Reminder-time math + alarm helpers
│   ├── previews.js          IndexedDB cache: URL keys, pinning, cap, compression
│   └── format.js            Shared display helpers (dates, host, escaping)
├── background/
│   └── service-worker.js    Events, capture, auto-archive sweep, messages
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js             List + switcher views, create form, preview density
├── modal/
│   ├── modal.html
│   ├── modal.css
│   └── modal.js             Group-detail page: 3-column layout + sticky dock
├── options/
│   ├── options.html
│   ├── options.css
│   └── options.js           Settings: capture toggle, clear cache, density, backup
├── docs/                    PLAN, ARCHITECTURE, CONVENTIONS, CHANGELOG
└── icons/                   icon16/48/128.png
```

The service worker and UI scripts load as ES modules (`"type": "module"`), so
they can `import` from `lib/` and `config/`.

---

## Permissions

- `tabs` — query/create/close tabs.
- `alarms` — schedule reminders.
- `storage` — persist settings and groups.
- `notifications` — fire reminder notifications.
- `host_permissions: ["<all_urls>"]` — required for background
  `captureVisibleTab` (preview capture). Broad; could be narrowed later.

---

## Roadmap

1. ~~Foundation~~ — done (manifest, tokens, constants, models, storage,
   reminder math, preview cache, service worker).
2. ~~Popup UI~~ — done (group list + create form).
3. ~~Saved model~~ — done (every group saved; open all/one; remove tab/group).
4. ~~Previews~~ — done (browse-time capture, capped cache, thumbnails in UI).
5. ~~Group editing + detail page~~ — done (3-column layout, edit form,
   reminder schedule, stats, controls, quick add, sticky dock).
6. ~~Per-tab notes, done checkbox, manual reorder, pin groups~~ — done.
7. ~~Power features~~ — done (tags, auto-archive, export/import, search,
   duplicate merge, in-progress/done sections, save-window).
8. ~~Reminder calendar + exact times; live countdown~~ — done.
9. ~~Switcher popup view~~ — done (the second layout from the mockups).
10. ~~Preview compression~~ — done (downscale + WebP before storage).
11. ~~Clear-cache control~~ — done (in the options page).
12. ~~Options page~~ — done (capture toggle, clear cache, modal density, backup).
13. ~~Preview density~~ — done (popup + modal thumbnails → compact → minimal,
    two-column modal, Done dropdown).
14. **Custom date picker** — themed replacement for the native one.
15. **Popup create-form parity** — apply the themed stepper + vertical mode
    picker (the popup form still uses native controls).
16. **Browser verification** — exercise the flows in a real browser (so far
    validated by `node --check` only).

---

## Notes / things to revisit

- **Fonts in production**: `tokens.css` pulls Geist from Google Fonts via
  `@import`. Extensions shouldn't depend on remote CSS (MV3 CSP can block it and
  it fails offline). Before shipping, self-host the `.woff2` files under
  `assets/fonts/` and load them with `@font-face`.
- **Capture limits**: `captureVisibleTab` is rate-limited (~2/sec) and fails on
  browser-internal pages; capture is debounced and best-effort (errors ignored).
- **Host permission breadth**: `<all_urls>` is broad. Consider narrowing or
  using `activeTab` patterns if the capture strategy changes.
- **Previews only fill in going forward**: tabs open before this version loaded
  won't have thumbnails until revisited.