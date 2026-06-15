# Architecture

How the extension is put together and how data moves through it. For *what*
we're building and *why*, see [`PLAN.md`](./PLAN.md).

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
│   └── format.js              Shared display helpers (dates, host, escaping)
├── background/
│   └── service-worker.js      Coordinator: capture, alarms, auto-archive, messages
├── popup/
│   ├── popup.html · popup.css · popup.js     List + switcher views, create form
├── modal/
│   ├── modal.html · modal.css · modal.js     Group-detail page (3-col + dock)
├── options/
│   ├── options.html · options.css · options.js   Settings + backup
├── docs/
│   ├── PLAN.md                Spec & decisions (read this first)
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
| `lib/format.js` | Shared display helpers (`formatDate`, `relativeTime`, `hostOf`, `escapeHtml`, `safeHref`) | UI |
| `background/service-worker.js` | Event wiring; browse-time capture + compression (skipped when `capturePreviews` is off); hourly auto-archive sweep; `OPEN_GROUP_MODAL` | — (entry point) |
| `popup/popup.js` | List + switcher views, create form, preview-density toggle, archive UI; clicking a card sends `OPEN_GROUP_MODAL` | — (entry point) |
| `modal/modal.js` | The group-detail page (3-column + sticky dock). Reads `?groupId=…` and persists every change through `lib/`. | — (entry point) |
| `options/options.js` | Settings page: capture toggle, clear cache, modal density, export / import | — (entry point) |

---

## Where data lives

- **`chrome.storage.local`** — settings and the groups array. Small structured
  JSON. Sole gatekeeper: `lib/storage.js`.
- **IndexedDB** (`tabbit-previews`) — tab preview screenshots, compressed to
  small WebP thumbnails. Sole gatekeeper: `lib/previews.js`. Keyed by URL,
  size-capped (~20 MB), with pinning so grouped tabs' previews survive eviction.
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
  ├─ render(): pull TabGroup from storage, set tab title+favicon, paint 3 cols + dock
  ├─ Left col (tabbed): Edit (form + controls) · Info (calendar + exact times + stats)
  │    Info renders lazily — only when visible — so stats don't scan IndexedDB each render
  ├─ Middle col: search filter → In progress / Done sections → renderTabCard for each
  │    hover  → previewTab(id)  → renderDetailPane (transient)
  │    click  → selectTab(id)   → renderDetailPane (locked)
  │    drag or ↑/↓ on grip → reorder (in-progress, manual order)
  ├─ Right col: detail of displayedTab(group) = hovered ?? selected
  │    big preview, safeHref URL, autoresize note, meta, Open / Remove (undoable)
  └─ Sticky dock: progress %, live time-left countdown, Open all, two-step Delete
```

`hoveredTabId` is suppressed while the note textarea has focus, so an
in-progress note can never be wiped by mouse movement. A 1-second ticker repaints
only the dock's time-left so it counts down without a full re-render.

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
       → archived = true, archivedAt = now → upsertGroup → clearReminders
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
| `chrome.alarms` | Schedule reminders + the hourly auto-archive sweep |
| `chrome.storage.local` | Persist settings and the groups list |
| `chrome.notifications` | Show desktop notifications when reminders fire |
| `chrome.windows` | Detect window focus changes to trigger capture |
| `chrome.runtime.sendMessage` | Popup/modal ask the worker to schedule/clear alarms or open the detail page |
| `IndexedDB` | Store preview thumbnails (and total their size) |
| `OffscreenCanvas` | Downscale + WebP-encode previews before storage |

---

## Design system

The look is defined once in `config/tokens.css` (CSS variables) and mirrored in
`config/constants.js` where JS needs the same values (e.g. group colors). See
[`CONVENTIONS.md`](./CONVENTIONS.md#ui) for the UI rules that go with it.

- **Accent:** indigo `#6366F1` (reserved for the UI, so it isn't a group color;
  white text sits on it).
- **Surfaces:** near-black, layered — `#0D0D0D` → `#161618` → `#1E1E22`.
- **Type:** Geist for the UI, Geist Mono for numbers, dates, URLs, cache sizes.
- **Feel:** soft rounded corners, hairline borders, roomy spacing, thin icons.