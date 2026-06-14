# Tabbit

## Why Tabbit?

It is a problem for me to have a lot of open tabs in my browser, especially when doing research or assignments. These tabs can look cluttered that I can't even see the name of the tab. So, I created Tabbit as my personalized tab manager to keep my tabs organized based on their category. 

---

## Installation

Tabbit isn't on the Chrome Web Store — it runs as an unpacked extension.

1. **Get the code** — download or clone this repo to a folder you'll keep
   (the browser loads it from disk, so don't delete it after installing):
   ```bash
   git clone https://github.com/josh-uudal/tabbit.git
   ```
2. **Check the icons**: make sure `icons/` contains `icon16.png`, `icon48.png`,
   and `icon128.png`. Any placeholders work (e.g. favicon.io).
3. **Open the extensions page** in a Chromium browser:
   - Chrome: `chrome://extensions`
   - Brave: `brave://extensions`
   - Opera GX: `opera://extensions`
4. **Enable Developer mode** (toggle in the top-right corner).
5. **Click "Load unpacked"** and select the `tabbit` folder (the one containing
   `manifest.json`).
6. The **Tabbit** icon appears in your toolbar; pin it for easy access, then
   click it to open the popup.

## What it is

A Manifest V3 browser extension (Chrome · Brave · Opera GX) for **saving groups
of tabs** with color coding, deadlines, adaptive reminders, and thumbnail
previews. Every group is *saved*: its tabs are snapshotted and closed to free
memory, then reopened on demand.

> See [`docs/PLAN.md`](./docs/PLAN.md)
> for the full spec and [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) for history.

---

## Features

### Groups & tabs
- **Save tab groups** — pick from your open tabs; Tabbit snapshots them (URL,
  title, favicon, preview), closes them, and keeps the group until you delete it.
- **Save current window** — one click to capture every tab in the window.
- **Color coding** — six group colors (blue, red, yellow, green, pink, purple).
- **Tags** — free-form labels on a group, filterable from the popup.
- **Per-tab notes**, a **done** checkbox, and **manual reorder** (drag *or*
  keyboard via the grip handle).
- **Duplicate detection** — a banner offers a one-click merge of duplicate URLs,
  with **undo**.
- **Search/filter** tabs by title, host, or URL.

### Deadlines & reminders
- Set a deadline and **how many** reminders fire (0–10). The **mode** decides
  *when* they land between now and the deadline:
  - **Procrastinator** — cluster near the deadline
  - **Consistency** — spread evenly
  - **Quick** — cluster early
- Reminders fire as desktop notifications even while everything is closed.
- The **Info** tab shows a **calendar** of reminder days plus the **exact date
  and time** of each reminder.
- **Auto-archive** — groups that are overdue *and* fully done are archived
  automatically (hourly sweep); archived groups live in a collapsible section and
  can be restored.

### The group-detail page
Opens in its own browser tab; the tab's **title and favicon reflect the group**.
A three-column layout:
- **Left** — tabbed **Edit** (name / color / deadline / reminders / mode / tags /
  group controls) and **Info** (reminder calendar + stats).
- **Middle** — the tab list, split into collapsible **In progress** / **Done**
  sections, each card showing a preview, title, host, and *saved / last-opened*
  metadata, with a quick **open-in-new-tab** shortcut. A **+** adds a tab by URL.
- **Right** — the selected tab's large preview, clickable URL, auto-resizing
  note, meta, and **Open / Remove** actions (remove is undoable).
- A **sticky dock** spans the bottom: progress, a **live time-left countdown**
  (shows seconds inside the final hour), **Open all**, and a **two-step
  confirm Delete**.

### Popup
- Two layouts, toggleable: a vertical **list** and a horizontal **switcher**
  (group chips + a preview-tile grid with an *Expand view* button).
- Pin groups, open-all, tag filter, running cache total.

### Previews & data
- Screenshots are captured as you browse (debounced), **downscaled and re-encoded
  to small WebP thumbnails** before storage, cached in IndexedDB with an LRU
  size cap (pinned for saved groups).
- **Export / import** all groups + settings as a JSON backup.

---

## Tech

- **Manifest V3** WebExtension; service worker declared `"type": "module"`.
- **Vanilla JS** (ES modules) with **JSDoc** typedefs — no framework, no build.
- **`chrome.storage.local`** for settings + groups; **IndexedDB** for preview
  blobs; **`OffscreenCanvas`** for preview compression.

No compile step — load the folder straight into the browser.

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
│   └── options.html           Settings page (stub)
├── docs/
│   ├── PLAN.md                Spec & decisions (read this first)
│   ├── ARCHITECTURE.md        Module responsibilities & data flow
│   ├── CONVENTIONS.md         Coding & documentation conventions
│   └── CHANGELOG.md           Version history
└── icons/
    └── icon16.png · icon48.png · icon128.png
```

### How the pieces connect

| File | Role |
|---|---|
| `manifest.json` | Declares permissions; registers the service worker and popup |
| `config/constants.js` | Modes, group colors, defaults, storage keys |
| `config/tokens.css` | The visual design system as CSS variables |
| `lib/models.js` | Data shapes (`TabGroup`, `SavedTab`) + factory functions |
| `lib/storage.js` | Sole gateway to `chrome.storage.local`; export/import; auto-archive predicate |
| `lib/reminders.js` | Reminder-time curve + alarm create/clear helpers |
| `lib/previews.js` | Sole gateway to the IndexedDB preview cache; capture compression |
| `lib/format.js` | Shared formatting helpers used by both UIs |
| `background/service-worker.js` | Capture; alarms→notifications; auto-archive sweep; `OPEN_GROUP_MODAL` |
| `popup/popup.js` | List/switcher views, create form, export/import; delegates scheduling |
| `modal/modal.js` | Group-detail page; reads `?groupId=…` and persists via `lib/` |

---

## Design system

- **Accent:** indigo `#6366F1` (reserved for the UI, so it isn't a group color;
  white text sits on it).
- **Surfaces:** near-black, layered — `#0D0D0D` → `#161618` → `#1E1E22`.
- **Type:** Geist for the UI, Geist Mono for numbers, dates, URLs, cache sizes.
- **Feel:** soft rounded corners, hairline borders, roomy spacing, thin icons.

All values live in `config/tokens.css` (CSS) and `config/constants.js` (JS).

---

## Getting started

1. Ensure `icons/` has `icon16.png`, `icon48.png`, `icon128.png` (any placeholders
   work — try [favicon.io](https://favicon.io/)).
2. Open `chrome://extensions` (or `brave://extensions`).
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the `tabbit` folder.
5. The Tabbit icon appears in the toolbar — click it to open the popup.

After editing files, reload the extension from the extensions page to pick up
changes.

### Usage

1. Click the toolbar icon, then **New group** (or **Save window**).
2. Tick the tabs to include, give the group a name, pick a color, and optionally
   set a deadline, reminder count, and mode.
3. Click **Save group** — the tabs are snapshotted and closed.
4. Click a group to open its **detail page** in a new tab; edit it, add notes,
   reorder, mark tabs done, or reopen them.
5. If you set a deadline, reminders schedule automatically and fire as
   notifications.

> Extensions can't capture `chrome://` or extension pages, so the tab picker and
> preview capture skip them.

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

## Manifest V3 notes

- **Service workers aren't persistent** — durable state lives in storage, never
  in module-level variables.
- **UI surfaces reload every time they open** — they re-read storage on open.
- **Contexts talk by message passing** — the popup/modal and worker can't call
  each other's functions.
- **The extension APIs are async** — `async`/`await` throughout.

More detail in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and
[`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md).

---

## Documentation

| Doc | What's in it |
|---|---|
| [`docs/PLAN.md`](./docs/PLAN.md) | The spec: decisions, data model, roadmap |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Module responsibilities and data flow |
| [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) | Naming, code style, and doc conventions |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) | What changed, version by version |

---

## License

A personal project. Use it however you like.
