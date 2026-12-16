# Architecture

How the extension is put together and how data moves through it. For *what*
Tabbit does, see the [`README`](../README.md).

---

## Tech stack

- **Manifest V3** WebExtension (Chrome · Brave · Opera GX); service worker
  declared `"type": "module"`.
- **Vanilla JS** (ES modules) with **JSDoc** typedefs — no framework, no build.
- **`chrome.storage.local`** for settings + groups; **IndexedDB** for preview
  blobs; **`OffscreenCanvas`** for preview compression.

No compile step — load the folder straight into the browser. See
[Why no build step](#why-no-build-step).

---

## Project structure

```
tabbit/
├── manifest.json              Extension config, permissions, entry points
├── README.md
├── config/
│   ├── constants.js           Modes, group colors, defaults, storage keys
│   └── tokens.css             Design system (CSS variables)
├── lib/
│   ├── models.js              Data shapes + factory functions
│   ├── storage.js             chrome.storage.local CRUD + export/import + archive
│   ├── reminders.js           Reminder-time math + alarm helpers
│   ├── previews.js            IndexedDB cache + WebP compression + LRU eviction
│   ├── tracking.js           Follow-navigation link map (chrome.storage.session)
│   ├── collections.js         No-deadline groups: left off at, status, resume, random, Rediscover
│   ├── departures.js          Deadline status + countdown strings; paints and re-ticks them
│   └── format.js              Shared display helpers (dates, host, escaping)
├── background/
│   └── service-worker.js      Coordinator: capture, alarms, auto-archive, messages
├── popup/
│   ├── popup.html · popup.css · popup.js     List + switcher layouts, create form
├── modal/
│   ├── modal.html · modal.css · modal.js     Group-detail page (3-col + dock)
├── options/
│   ├── options.html · options.css · options.js   Settings + backup
├── docs/
│   ├── ARCHITECTURE.md        Module responsibilities & data flow (this file)
│   ├── CONVENTIONS.md         Coding & documentation conventions
│   └── CHANGELOG.md           Version history
└── icons/
    └── icon16.png · icon48.png · icon128.png
```

---

## The three contexts

A browser extension runs code in separate, isolated contexts. Ours has three:

1. **Background service worker** (`background/service-worker.js`) — the
   always-available coordinator. No DOM. It listens for events (alarms firing,
   messages from the UI, tab activity) and reacts. It spins up when needed and
   goes idle otherwise, so durable state always lives in storage.

2. **UI surfaces** — normal web pages with a DOM. We have three:
   - `popup/` — the toolbar popup: the group list and the create-group form.
   - `modal/` — the group-detail page, opened in its own browser tab via
     `chrome.tabs.create({ url: chrome.runtime.getURL("modal/modal.html?…") })`.
   - `options/` — the settings page (`options_ui`, opens in a tab): preview
     capture toggle, clear cache, modal density, and export / import.

3. **Shared libraries** (`lib/`, `config/`) — plain ES modules imported by both
   of the above. No context of their own; just reusable logic and values.

These contexts can't call each other's functions directly. The worker and the
UI communicate by **message passing** (`chrome.runtime.sendMessage`).

---

## Module responsibilities

| Module | Owns | Imported by |
|---|---|---|
| `config/constants.js` | Modes, group colors, defaults, storage keys | everything |
| `config/tokens.css` | The visual design system (CSS variables) | every UI stylesheet |
| `lib/models.js` | Data shapes + factory functions (`createTabGroup`, `createSavedTab`) | UI, worker |
| `lib/storage.js` | All `chrome.storage.local` reads/writes; export/import; `isAutoArchivable` | UI, worker |
| `lib/reminders.js` | Reminder-time math, alarm create/clear | worker, UI |
| `lib/previews.js` | IndexedDB screenshot cache: URL keys, pinning, size cap, `compressPreview` | UI, worker |
| `lib/tracking.js` | The browser-tab → saved-tab map behind follow-navigation | worker |
| `lib/collections.js` | Groups with no deadline: where each tab left off (title / scroll / note), its status, which tab to resume, random and Rediscover picks | UI |
| `lib/departures.js` | A group's deadline status (in code: delayed / boarding / ontime / departed / none; on screen: Overdue / Due soon / On track / Done) and its strings; `paintDeparture` / `refreshDepartures` put them on elements and re-tick them | UI |
| `lib/format.js` | Shared display helpers (`formatDate`, `relativeTime`, `hostOf`, `escapeHtml`, `safeHref`) | UI |
| `background/service-worker.js` | Event wiring; browse-time capture + compression (skipped when `capturePreviews` is off); hourly auto-archive sweep; `OPEN_GROUP_MODAL` | — (entry point) |
| `popup/popup.js` | Two layouts at one width — **board** (Deadlines then Collections, one row per group, unfolding in place to its tabs; comfortable or compact rows; keyboard control) and **switcher** (one group with previews) — plus the create form, tag filter, and archive section; opening a group sends `OPEN_GROUP_MODAL` | — (entry point) |
| `popup/panel.js` | The side panel's group list. The side panel loads `popup/panel.html`, a copy of `popup.html` whose `<body data-surface="panel">` marks it (Brave doesn't reliably load a `default_path` with a query string). Edit `popup.html` only, then run `node scripts/sync-panel-html.mjs`; `test/panel-html.test.mjs` fails if they drift. The harness still uses `?surface=panel`. popup.js reads either once (`SURFACE`) and, in panel mode, hands the main list to `renderPanel` — **icons** (two lines per group, icon rows capped at two with a `+N` dropdown) or **tree** — redraws on `chrome.storage.onChanged`, never calls `window.close()`, and adds the current tab from its own window. Actions go through the stored group, never a search-filtered copy | `lib/sidepanel.js`, `lib/departures.js` |
| `lib/sidepanel.js` | Pure side panel helpers: icons per row, overflow split, search filter, `hasSidePanel`, `applyToolbarAction` (popup vs side panel on the toolbar button), the right-click menu item, `openFromShortcut` (side panel, or the popup where there is none) | — |
| `modal/modal.js` | The group-detail page (3-column + sticky dock). Reads `?groupId=…` and persists every change through `lib/`. | — (entry point) |
| `options/options.js` | Settings page: capture toggle, clear cache, modal density, export / import | — (entry point) |

---

## Where data lives

- **`chrome.storage.local`** — settings and the groups array. Small structured
  JSON. Sole gatekeeper: `lib/storage.js`.
- **IndexedDB** (`tabbit-previews`) — tab preview screenshots, compressed to
  small WebP thumbnails. Sole gatekeeper: `lib/previews.js`. Keyed by URL,
  size-capped (~20 MB), with pinning so grouped tabs' previews survive eviction.
- **`chrome.storage.session`** — the follow-navigation link map (browser tab id
  → `{groupId, tabId}`). Sole gatekeeper: `lib/tracking.js`. Session-scoped on
  purpose: it survives a service-worker restart but dies with the browser, just
  like the tab ids it keys on. Only groups with `followNavigation` write to it.
- **`localStorage`** — cosmetic UI preferences only (active left tab, popup view
  mode, collapsed sections, the Done dropdown's open state). Never domain data.
  Behavior settings (default mode + count, preview capture, preview/tab
  densities) are domain settings and live in `chrome.storage.local`.

---

## Key flows

### Capturing previews (as you browse)

```
tab switch / page load / window focus
  └─ service worker debounces (~800ms)
       └─ captureVisibleTab(window, {jpeg, q60})        (skips non-http pages)
            └─ compressPreview(blob): downscale ≤480px → WebP   (OffscreenCanvas)
                 └─ putPreview(previewKeyForUrl(url), blob, {pinned:false})
                      └─ enforceCap(): evict oldest UNPINNED if over ~20 MB
```

### Saving a group

```
Popup UI
  ├─ user picks open tabs, name, color, deadline, reminder count, mode
  ├─ createSavedTab(...) + previewKey = previewKeyForUrl(url)   (models / previews)
  ├─ createTabGroup(...)                                        (models.js)
  ├─ pinPreviews(previewKeys)   → protect from eviction         (previews.js)
  ├─ chrome.tabs.remove(tabIds) → close the tabs
  ├─ upsertGroup(group)                                         (storage.js)
  └─ sendMessage({ SCHEDULE_REMINDERS, group })  ──▶ service worker
```

### Opening a group's detail page

```
click group card in popup
  ├─ popup → sendMessage({ OPEN_GROUP_MODAL, groupId })
  ├─ service worker → chrome.tabs.create({ url: "modal/modal.html?groupId=…" })
  └─ popup → window.close()

…the new tab loads modal/modal.js…
  ├─ Sidebar: search → palette · New group · Save this window · then every group,
  │    click → switchGroup(id) swaps GROUP_ID in place and history.replaceState's
  │    the URL — no new tab, no round trip via the popup
  ├─ Ctrl/Cmd+K → command palette: searches every group's tabs (title, host, URL,
  │    note) plus group names; ↵ opens a tab or jumps to a group
  ├─ render(): pull TabGroup from storage, set tab title+favicon, paint the page
  ├─ Header: colour dot (popover) · click-to-rename title · tabs badge
  │    summary line ("Due 8 Aug · 3 reminders · Consistency · #manga") → expands settings
  │    follow chip beside it → setFollow(): saves at once via updateGroup, Undo toast
  │    progress + live time-left bars · Open all · ⋯ menu (pin / mark all / delete)
  ├─ Settings panel (collapsed by default): deadline + reminders + mode · tags +
  │    follow-navigation · reminder calendar · stats. The calendar and stats render
  │    only while it's open — they scan IndexedDB for every tab's preview.
  ├─ Content: search filter → In progress / Done sections → renderTabCard for each,
  │    flowed into an auto-filling card grid across the full page width
  │    click  → selectTab(id) → opens the detail drawer
  │    drag or ↑/↓ on grip → reorder (in-progress, manual order)
  └─ Drawer (over the list, Esc or scrim closes): big preview, safeHref URL,
       "followed from" + Revert, autoresize note, meta, Open / Remove (undoable)
```

The layout deliberately gives permanent width to nothing but the tab list: group
settings are one summary line until asked for, and the selected tab's detail is
a drawer rather than a third column. A 1-second ticker repaints only the header's
time-left so it counts down without a full re-render.

### Following navigation (opt-in, per group)

Off by default. When `TabGroup.followNavigation` is on, a saved tab tracks where
you got to instead of where you started — the manga-chapter case.

```
Popup / modal "open" action
  └─ openTrackedTabs(group, tabs)                                    (tracking.js)
       ├─ chrome.tabs.create(...) per saved tab  ← always local, never blocks on the worker
       └─ if followNavigation: sendMessage({ TRACK_TABS, groupId, links })  ──▶ worker
            └─ trackOpenedTabs(): re-check the toggle, then trackTab(...) per link

…user browses on in that tab…
chrome.tabs.onUpdated (url change, then "complete")
  └─ syncTrackedTab():
       ├─ getTracked(tabId) → bail if untracked
       ├─ bail (and untrack) if the group is gone or no longer follows
       ├─ isFollowable(next, saved): http(s) AND same hostname  ← wandering off-site is ignored
       ├─ first move only: originalUrl / originalTitle ← the URL as saved
       ├─ rewrite url, previewKey, title, favIconUrl, syncedAt
       ├─ unpinPreviews([old key]); the new page is pinned by the capture that follows
       └─ upsertGroup(group)

chrome.tabs.onRemoved → untrackTab(tabId)
```

Scroll position rides along with it. On every `complete` for a tracked tab the
worker injects a debounced reporter (`chrome.scripting`, isolated world) that
posts `SCROLL_POSITION` (`y` in px, `pct` 0–100 of the scrollable height) on
scroll and on `pagehide` — `onRemoved` fires too late to read a closing tab. The saved offset is re-applied **once per open**, and only
while the tab is still on the page that was saved; a followed navigation resets
it to the top, since a new chapter should not open halfway down.

### Recurring groups

```
hourly tabbit-maintenance alarm → runMaintenance()
  ├─ isDueForReset(g)?  → applyRecurringReset(g)      (storage.js)
  │     untick every tab · clear preDoneIndex · lastResetAt = now
  │     roll deadline forward past now → clearReminders + scheduleReminders
  └─ else isAutoArchivable(g)? → archive
```

Reset is checked first and `continue`s: a group that just rolled over is no
longer "overdue and all done", so it must not be archived on the same sweep.
`isAutoArchivable` also excludes recurring groups outright.

The rewrite is silent but never lossy: the detail pane shows "Followed … ·
originally <url>" with a **Revert** button (itself undoable via toast), and tab
cards read "Followed 5m ago" in place of "Opened".

### Scheduling & firing reminders

```
Service worker receives SCHEDULE_REMINDERS
  ├─ computeReminderTimes(deadline, count, mode)   (reminders.js)
  └─ chrome.alarms.create("reminder-{groupId}-{i}", { when })

…later, an alarm fires…
chrome.alarms.onAlarm → parseAlarmName → getGroup → notifications.create
```

### Auto-archiving (background sweep)

```
onInstalled / onStartup → ensureMaintenance()
  ├─ chrome.alarms.create("tabbit-maintenance", { periodInMinutes: 60 })
  └─ runMaintenance(): for each group where isAutoArchivable (overdue + all done)
       → archived = true, archivedAt = now, archiveUnseen = true → upsertGroup → clearReminders

popup / side panel / group page open → autoArchiveNotice() → toast with Restore
  └─ read or dismissed → archiveUnseen = false (closing early keeps it for next time)
```

The "tabbit-maintenance" alarm is distinguished from reminder alarms in
`handleAlarm` before `parseAlarmName` runs.

### Backup

```
options → exportData()  → JSON { kind, version, settings, groups }  → download
options → importData(json) → normalize + merge by id (imported wins) → storage
```
Preview blobs are not exported; they regenerate on next visit.

---

## Diagram

```mermaid
flowchart LR
  subgraph UI["UI surfaces"]
    P["popup: group list + create"]
    MD["modal: 3-col kanban detail"]
  end
  subgraph SW["service worker"]
    C["browse-time capture + compress"]
    A["alarms → notifications"]
    AA["maintenance → auto-archive"]
    M["message handlers"]
  end
  subgraph DATA["storage"]
    S["chrome.storage.local"]
    I["IndexedDB (previews)"]
  end

  C -->|"putPreview"| I
  P -->|"read / write"| S
  P -->|"pin / close + save"| I
  P -->|"OPEN_GROUP_MODAL"| M
  M -->|"chrome.tabs.create"| MD
  MD -->|"read / write"| S
  MD -->|"getPreview / unpin"| I
  MD -->|"SCHEDULE / CLEAR_REMINDERS"| M
  M -->|"schedule"| A
  A -->|"getGroup"| S
  AA -->|"archive overdue+done"| S
```

---

## Why no build step

The project is plain ES modules loaded directly by the browser. That keeps the
feedback loop tight for learning: edit a file, reload the extension, see the
change — no bundler, transpiler, or `node_modules` in between. TypeScript or
bundling would be a deliberate future step, not a starting assumption.

---

## Manifest V3 constraints

These shape much of the design above:

- **Service workers aren't persistent** — durable state lives in storage, never
  in module-level variables.
- **UI surfaces reload every time they open** — they re-read storage on open.
- **Contexts talk by message passing** — the popup/modal and worker can't call
  each other's functions.
- **The extension APIs are async** — `async`/`await` throughout.

---

## Key APIs used

| API | What it does here |
|---|---|
| `chrome.tabs` | Query open tabs; create, close, and screenshot them |
| `chrome.tabs.captureVisibleTab` | Capture the active tab for previews |
| `chrome.tabs.onUpdated` / `onRemoved` | Drive preview capture and follow-navigation |
| `chrome.alarms` | Schedule reminders + the hourly auto-archive sweep |
| `chrome.storage.local` | Persist settings and the groups list |
| `chrome.storage.session` | Hold the follow-navigation link map for the browser session |
| `chrome.scripting` | Inject the scroll reporter / restorer into followed tabs |
| `chrome.notifications` | Show desktop notifications when reminders fire |
| `chrome.windows` | Detect window focus changes to trigger capture |
| `chrome.runtime.sendMessage` | Popup/modal ask the worker to schedule/clear alarms, reopen tabs, or open the detail page |
| `IndexedDB` | Store preview thumbnails (and total their size) |
| `OffscreenCanvas` | Downscale + WebP-encode previews before storage |

---

## Design system

The look is defined once in `config/tokens.css` (CSS variables) and mirrored in
`config/constants.js` where JS needs the same values (e.g. group colors). See
[`CONVENTIONS.md`](./CONVENTIONS.md#ui) for the UI rules that go with it.

Dark by default, light as a setting. `lib/theme.js` runs in each page's head,
puts `data-theme` on `<html>` and follows the setting; `tokens.css` holds both
palettes, so no surface needs theme rules of its own.

- **Accent:** amber `#FFB000`, dark text on it. Actions and the "due soon"
  status only, so it isn't a group color.
- **Surfaces:** warm black, layered — `#0B0A08` → `#15130F` → `#1C1915`.
- **Type:** Atkinson Hyperlegible Next for everything; `.mono` only evens out
  digit widths. Sizes come from the `--text-*` scale.
- **Status:** every group's deadline status comes from `lib/departures.js`.
- **Feel:** tight corners, hairline borders, roomy spacing, thin icons.