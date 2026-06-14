# Architecture

How the extension is put together and how data moves through it. For *what*
we're building and *why*, see [`PLAN.md`](./PLAN.md).

---

## The three contexts

A browser extension runs code in separate, isolated contexts. Ours has three:

1. **Background service worker** (`background/service-worker.js`) — the
   always-available coordinator. No DOM. It listens for events (alarms firing,
   messages from the UI, tab activity) and reacts. It spins up when needed and
   goes idle otherwise, so durable state always lives in storage.

2. **UI surfaces** — normal web pages with a DOM. We have two:
   - `popup/` — the toolbar popup: the group list and the create-group form.
   - `modal/` — the group-detail page, opened in its own browser tab via
     `chrome.tabs.create({ url: chrome.runtime.getURL("modal/modal.html?…") })`.
     A future `options/` would be a third.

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
| `background/service-worker.js` | Event wiring; browse-time capture + compression; hourly auto-archive sweep; `OPEN_GROUP_MODAL` | — (entry point) |
| `popup/popup.js` | List + switcher views, create form, export/import, archive UI; clicking a card sends `OPEN_GROUP_MODAL` | — (entry point) |
| `modal/modal.js` | The group-detail page (3-column + sticky dock). Reads `?groupId=…` and persists every change through `lib/`. | — (entry point) |

---

## Where data lives

- **`chrome.storage.local`** — settings and the groups array. Small structured
  JSON. Sole gatekeeper: `lib/storage.js`.
- **IndexedDB** (`tabbit-previews`) — tab preview screenshots, compressed to
  small WebP thumbnails. Sole gatekeeper: `lib/previews.js`. Keyed by URL,
  size-capped (~20 MB), with pinning so grouped tabs' previews survive eviction.
- **`localStorage`** — cosmetic UI preferences only (active left tab, popup view
  mode, collapsed sections). Never domain data.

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
popup → exportData()  → JSON { kind, version, settings, groups }  → download
popup → importData(json) → normalize + merge by id (imported wins) → storage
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