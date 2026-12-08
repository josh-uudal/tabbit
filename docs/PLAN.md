# Tabbit — Project Plan & Spec

This document captures every design and architecture decision so far. It's the
single source of truth for the project. Update it as decisions change.

## What this is

A Chromium browser extension (Chrome, Brave, Opera GX) for **saving groups of
tabs** with color coding, deadlines, smart reminders, and previews. Built as a
learning project for web development and the WebExtensions APIs.

Target: **Manifest V3**. Current version: **0.5.0**.

---

## Design system (Departures, 2026-10-02)

Chosen from the redesign canvas; rationale and the status rules are in
[the Departures spec](superpowers/specs/2026-10-02-departures-design.md).

| Decision | Value |
|---|---|
| Personality | Departure board — time is the identity |
| Accent color | Amber `#FFB000`, dark text (`#1A1200`) on it. Actions and "boarding" only |
| UI font | IBM Plex Sans |
| Data font | IBM Plex Mono — used for all numbers, dates, URLs, cache sizes |
| Display font | Doto (dot matrix, self-hosted) — countdowns and status flaps only |
| Surfaces | Warm black, layered: base `#0B0A08` → surface `#15130F` → card `#1C1915` |
| Corners | Tight: 4 / 6 / 8 / 10 px |
| Borders | Hairline (0.5px), subtle dividers rather than heavy boxes |
| Type scale | 10 / 11 / 12 / 13 / 14 / 16 / 20 / 26 px, as `--text-*` tokens only |
| Status | Delayed / Boarding / On time / Departed / No deadline, from `lib/departures.js` |
| Spacing | Roomy & breathable |
| Icons | Thin line-style |
| Native controls | `color-scheme: dark` so the scrollbar and date picker render dark |
| Checkbox | Custom rounded square (`input[type=checkbox].check`) — accent fill + dark check on done; lives in `tokens.css` |

All color tokens live in `config/tokens.css` and `config/constants.js`.

### Tab group colors

Six colors used as visual labels: `blue #5B9BFF` · `red #E5484D` ·
`yellow #2FC1D3` · `green #59C96B` · `pink #F06BA8` · `purple #A78BFA`.
The `yellow` key renders cyan: amber is the accent, and a yellow label beside
an amber "boarding" flap would read as the same thing. The key is unchanged so
saved groups keep their colour without a migration.

### Departure status

Every group has one status, computed only in `lib/departures.js`:
**Delayed** (deadline passed), **Boarding** (under 24 h left), **On time**,
**Departed** (has a deadline and every tab is done), or **No deadline**. The
group header shows it on the right as a flap plus board-size split-flap
countdown tiles, with the exact departure ("Departs Sat 3 Oct, 08:00") above
them; the rail
splits *Departures* (soonest first, with a compact countdown) from
*Collections* (no deadline); board columns and popup cards carry it too. The
detail page re-ticks every countdown once a second. Progress, in the header
and on each board column, is one segment per tab (a continuous bar past 24
tabs), filled in the group's own colour.

### Collections

A group with no deadline is a **collection**: something you come back to
rather than finish by a date. `lib/collections.js` decides everything about
one. Its header swaps the departure board for a **last-visit** board (tiles
counting since the group was last opened, a *New* / *Standby* / *Idle* flap —
idle after 30 days) and says what kind it is ("8 tabs · follows navigation" or
"· bookmarks"). Each tab shows **where you left off**, first that applies: a
chapter-style marker or the new words in the page title it followed to
("Ch. 1128", "Ep. 812", "#3012"), how far down the page you scrolled ("42%
read"), or the first line of your note. In the timetable a collection's
columns are *Last visit* and *Reading / Saved / Idle / Finished*; *Last
visited* and *Longest unvisited* sorts work for any group. A following
collection offers **Resume** (the unfinished tab you were last in); every
collection offers **Open a random one** (never the one you just opened, unless
it is the only one). A **bookmark** collection (not following) also gets a
**Rediscover** shelf: up to three unfinished tabs not opened — or, never
opened, not saved — in 30+ days, with *Shuffle*. The rail and popup rows show
the last visit and tick it live; popup rows offer *Resume* and *Random*.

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
  **density** toggle (timetable → thumbnails → compact → minimal), an optional **two-column**
  layout toggle, and a **+ add-tab** row. The list splits into collapsible
  **In progress** / **Done** sections. Each card: preview/favicon, title, host,
  *saved / last-opened* metadata, note marker, done checkbox,
  **open-in-new-tab** shortcut, and a drag grip (drag **or** ↑/↓ to reorder,
  in-progress + manual order only). The default **timetable** density lays
  each card out as a departures row — No. / tab / saved / status (*Next*,
  *Queued*, *Done*) under one set of column heads; a narrow list drops No. and
  Saved so titles stay readable. Duplicate URLs surface a **merge** banner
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
- **Popup views** — a **board** layout and a **switcher** layout (group chips +
  preview-tile grid), chosen in the header's view menu and saved in settings.
  The **board** is a departures board: one row per group, *Departures*
  (groups with a deadline — soonest first, departed last) then *Collections*
  (no deadline — time since the last visit, *Idle* past 30 days). Rows come in
  **comfortable** (countdown over status, name over "Next: …") or **compact**
  (one line) density. A row unfolds in place to its tabs plus *Open all /
  + This tab* (there is no *Continue* — the tabs are right there); every group action (add current tab, pin, archive,
  open all, expand view) floats in on hover or focus, in the same order as the
  switcher. Keyboard: ↑↓ or j/k move, → / ← fold, A adds the current tab, O
  opens all. Both layouts honor the **tab density** setting (thumbnails →
  compact → minimal) for the tabs they show. Completed tabs collapse into a
  **Done** dropdown. The header carries the amber mark, a live clock, and
  *New group* as the primary action (it opens the create form; *Select all*
  there takes the whole window).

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
  popupLayout: "list" | "switcher"                    // popup layout
  popupRowStyle: "comfortable" | "compact"            // popup board row density
  previewStyle: "thumb" | "compact" | "minimal"       // popup tab density
  detailView: "list" | "board"                        // detail page: one group, or the board
  boardGroupIds: string[]                             // board columns, in order
  boardCollapsedIds: string[]                         // board columns folded to a spine
  capturePreviews: boolean                            // screenshot tabs as you browse
  modalTabStyle: "timetable" | "thumb" | "compact" | "minimal" // detail-page tab-list density
  boardRowStyle: "comfortable" | "compact" | "minimal" // board column row density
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
  followNavigation: boolean        // opt-in: saved links move as you browse on
  repeat: "none"|"daily"|"weekly"|"monthly"   // unticks every tab each cycle
  lastResetAt: number | null       // epoch ms of the last reset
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
  originalUrl: string | null       // the URL as saved, once following rewrote url
  originalTitle: string | null     // the title that went with originalUrl
  syncedAt: number | null          // epoch ms url was last rewritten by following
  scrollY: number                  // px down the page, restored on reopen
  scrollPct: number | null         // the same as 0–100, for "42% read"; null until reported
}
```

**Done behavior.** When a tab is marked done it moves to the bottom of the
list; its previous index is stashed in `preDoneIndex`. Unchecking restores
the tab to that index (clamped to current length).

**One job per surface.** The popup picks a group and opens a tab from it. The
detail page works through a group's tabs. Options holds everything configurable.
When a surface takes on a second job, it pays for it in space that belonged to
its first — which is why the popup lost its density control and cache readout
(the Options page's job) and the detail page lost its permanent settings column
(the create form's job).

*Two popup layouts, deliberately.* Collapsing them to one was tried and
reverted: **list** (every group, all tabs as dense rows) and **switcher** (one
group, with previews) answer genuinely different questions — "where is that tab"
versus "what is in this group". What was actually wrong was that toggling
resized the window 380 ↔ 560 px; both now render at 560.

*Same actions, not the same chrome.* The two layouts differ in how they show
groups, never in what you may do to one — both action rows come from a single
builder in a fixed order, so the archive button does not move when you switch
view. Where they differ is weight: the switcher shows one group and can afford
buttons on show and a labelled **Expand view**, while a list card repeats per
group, so its actions are hover furniture and its expand is icon-only — until
a row is unfolded, when pin, archive and expand move to the end of its button
bar (add-tab and follow are already buttons there) and the tray goes. Open
all is only on that bar (and the O key), never in the tray. The one
real exception is the collapse caret, which is list-only because the switcher's
chip row already collapses every group but the selected one.

*Density stays a setting too.* Deriving it from the tab count was also tried and
dropped: how much detail you want depends on whether you already know the pages,
which the tab count cannot tell you. **Minimal** — favicon + title on one line,
host and time in the tooltip — is the point of the whole control, and it is the
densest way to find a known tab. The one thing genuinely derived is the detail
page's column count, which comes from the window width.

*The view control is one button, not a row of them.* It reads "List · Minimal"
and opens a popover listing both axes with the live option ticked. Cycling
buttons were rejected: they hide the available states and make every click a
guess about what comes next.

**The board is an order, not a canvas.** Panels are stored as an ordered list of
group ids and laid out by an auto-filling grid. Free x/y positioning was
rejected: coordinates chosen at one window size strand panels off-screen at
another, and recovering from that costs collision and reflow code forever. An
order reflows for free and is one array in settings.

*Folding is horizontal, because width is the only thing a column costs.* A
folded column is a 38px spine that holds its place in the order, with its name
set vertically and its progress painted up its own height. The spine still
earns its keep: hovering peeks at what it holds, and a tab dragged from another
column can be dropped onto it — the one way tabs cross groups on the board, so
parking a group doesn't stop you filing into it. Below the narrow breakpoint
folding becomes an accordion — one column open, the rest spines — held in
localStorage rather than `boardCollapsedIds`, since it describes the window
rather than the arrangement, and widening has to give back the board you had.

**Recurring groups.** A group with `repeat` set unticks every tab when its
period elapses, rolls its deadline forward past now, and reschedules reminders —
the hourly maintenance sweep does all three. Setting the cycle anchors it to
*today*, so choosing "weekly" on a Thursday resets on Thursdays rather than from
whenever the group happened to be created. Recurring groups are exempt from
auto-archive: "overdue and all done" describes the end of a cycle, not the end
of the group.

**Follow navigation.** Off by default, opt-in per group. Covers both halves of
"where you got to": which page, and how far down it. With it on, browsing
on from a reopened tab rewrites that saved tab's `url` / `title` / `previewKey`,
so a serial-reading group (manga chapters, a docs walkthrough, a course) stays
on the page you actually got to. Restricted to same-host http(s) navigations —
following you off-site would turn a stray click into silent data loss. The first
rewrite stashes `originalUrl` / `originalTitle`, so Revert always returns to the
page that was saved rather than to the previous chapter.

*Decision — why no per-navigation prompt.* Confirming each update was considered
and rejected: it fires once per page (dozens per reading session), the service
worker has no DOM to prompt from, and by the time an OS notification is answered
the user has usually navigated again. The choice belongs to the group, made once;
the safety net is that updates are visible and reversible, not gated.

`lib/storage.js` normalizes every group read, filling in `pinned`,
`lastOpenedAt`, `tags`, `archived`, `archivedAt`, `followNavigation`, `note`,
`preDoneIndex`, `originalUrl`, `originalTitle`, and `syncedAt` for older saved
groups that predate those fields.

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
│   └── popup.js             Board + switcher views, create form, densities
├── modal/
│   ├── modal.html
│   ├── modal.css
│   └── modal.js             Group-detail page: 3-column layout + sticky dock
├── options/
│   ├── options.html
│   ├── options.css
│   └── options.js           Settings: capture toggle, clear cache, density, backup
├── test/
│   ├── harness.html         Mounts a real surface against a fake chrome.*
│   ├── serve.py             Serves the repo for the harness, caching off
│   ├── mock-chrome.js       The fake extension API (storage, tabs, messaging)
│   ├── flows.popup.js       Browser assertions for the popup
│   ├── flows.modal.js       Browser assertions for the detail page
│   └── recurrence.test.mjs  Node: recurrence + archive maths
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
- `scripting` — inject the scroll reporter/restorer used by Follow navigation, so
  a reopened tab lands where you stopped reading.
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
14. **Custom date picker** — themed replacement for the native one. The last
    native control left: both deadline fields are still `datetime-local`.
15. ~~Popup create-form parity~~ — done (the create form's reminder count is the
    same themed stepper as the detail page, and its mode picker stacks
    vertically with the same dot markers).
16. ~~Browser verification~~ — done (`test/harness.html` runs the real popup and
    detail page against a mock `chrome.*`; see **Testing** below).

---

## Testing

Two layers, both dependency-free.

**Logic — Node.** Modules under `lib/` are imported directly against a fake
`chrome.storage`, so the reminder and recurrence maths can be checked without a
browser:

```
node test/recurrence.test.mjs
```

**Flows — a real browser.** `test/harness.html` mounts a **shipped** surface —
it fetches `popup/popup.html` or `modal/modal.html` and imports the real
`popup.js` / `modal.js`, so the harness cannot drift from the page it tests.
Only `chrome.*` is faked (`test/mock-chrome.js`): storage is in-memory, and
calls that would touch the browser are recorded on `chrome._log` instead of
happening. Assertions live in `test/flows.popup.js` and `test/flows.modal.js`.

It needs to be served rather than opened from disk, because ES modules and
`fetch` both refuse `file://`. Use the repo's own server, which sends
`Cache-Control: no-store` — `python -m http.server` doesn't, and Chrome then
runs a cached `popup.js` / `modal.js` against freshly edited flows:

```
python test/serve.py 8777
```

Then open `http://127.0.0.1:8777/test/harness.html?surface=popup&run=1`
(or `&surface=modal`). The page title becomes `PASS n` or `FAIL n`, results
print into the page, and `window.__results` holds them for a driver. Drop
`&run=1` to just sit in the surface and click around it by hand.

*What this catches that `node --check` cannot:* markup, styling and event
wiring meeting each other. The board's status bars, for instance, were being
hidden in JS by an attribute that a `display: flex` class overrode — valid CSS,
valid JS, wrong page. Several `.check` size rules were losing to the base rule
in `tokens.css` on specificity and doing nothing at all. Both are invisible to
a syntax check and obvious to the harness.

---

## Notes / things to revisit

- ~~**Fonts in production**~~ — done. (Since 2026-12-07 the faces are IBM Plex
  Sans and Mono, four static weights each; what follows describes the Geist
  setup they replaced.) Geist and Geist Mono were self-hosted under
  `assets/fonts/` and declared with `@font-face` in `tokens.css`. Both faces are
  variable, so one file per subset covers every weight (`font-weight: 100 900`),
  and `unicode-range` means the latin-ext files are only fetched if a glyph needs
  them — 92 KB on disk, ~52 KB actually loaded for English. This is what lets the
  README claim Tabbit makes no network requests at all, so **keep it that way**:
  a remote font, icon CDN, or analytics snippet would each cost that claim.
- **Capture limits**: `captureVisibleTab` is rate-limited (~2/sec) and fails on
  browser-internal pages; capture is debounced and best-effort (errors ignored).
- **Host permission breadth**: `<all_urls>` is broad. Consider narrowing or
  using `activeTab` patterns if the capture strategy changes.
- **Previews only fill in going forward**: tabs open before this version loaded
  won't have thumbnails until revisited.