# Tabbit — Browser Extension

A Chromium-based browser extension that groups tabs, color codes them, sets deadlines, and sends smart reminders based on your work style. Built as a learning project to explore web development and browser extension APIs.

Works on **Chrome**, **Brave**, and **Opera GX**.

---

## Features (Current)

- **Tab Grouping** — Select open tabs and group them with a custom name using Chrome's native `tabGroups` API.
- **Color Coding** — Assign a color to each group (blue, red, yellow, green, pink, purple, cyan, orange, grey).
- **Deadline Setting** — Attach a deadline to any tab group.
- **Smart Reminders** — Get notified before your deadline based on your chosen mode:
  - 🦥 **Procrastinator / Crammer** — Stays quiet early on, then reminds you at 75% of the timeline.
  - ⏱️ **Consistency** — Reminds you at the halfway point for a steady pace.
  - ⚡ **Quick** — Nudges you early at 25% so you knock it out fast.
- **Settings Page** — Switch between reminder modes anytime from the options page.

## Planned Features

- Multiple escalating reminders per group
- Tab previews with cached screenshots
- Edit and delete existing groups
- Side panel UI for a more spacious layout
- Tab search and filtering

---

## Project Structure

```
tabbit/
├── manifest.json              # Extension config, permissions, entry points
├── background/
│   └── service-worker.js      # Background logic: alarms, reminders, tab events
├── popup/
│   ├── popup.html             # Main popup UI
│   ├── popup.css              # Popup styling
│   └── popup.js               # Popup logic: list tabs, create groups
├── options/
│   ├── options.html           # Settings page
│   ├── options.css            # Settings styling
│   └── options.js             # Settings logic: save/load reminder mode
├── utils/
│   └── storage.js             # Shared helper functions for chrome.storage
└── icons/
    ├── icon16.png             # Toolbar icon
    ├── icon48.png             # Extensions page icon
    └── icon128.png            # Install/store icon
```

### How the pieces connect

| File | Role |
|---|---|
| `manifest.json` | Declares permissions, registers the service worker, popup, and options page |
| `service-worker.js` | Always-on background script — listens for alarms, handles reminder scheduling |
| `popup.js` | Runs when you click the extension icon — lists tabs, groups them, sends messages to the service worker |
| `options.js` | Runs on the settings page — reads and writes the reminder mode to storage |
| `storage.js` | Utility module with clean async wrappers around `chrome.storage.local` |

---

## Getting Started

### Prerequisites

- **Google Chrome**, **Brave**, or **Opera GX** (any Chromium-based browser)
- No build tools or dependencies needed — it's all vanilla JS

### Installation

1. Clone or download this folder.
2. Add icon images to the `icons/` directory:
   - `icon16.png` (16×16 px)
   - `icon48.png` (48×48 px)
   - `icon128.png` (128×128 px)
   - You can use any placeholder images to start. Try [favicon.io](https://favicon.io/) to generate a set quickly.
3. Open your browser and navigate to `chrome://extensions`.
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the `tab-manager-extension` folder.
6. The extension icon should appear in your toolbar — click it to open the popup.

### Usage

1. Click the extension icon to see all open tabs in the current window.
2. Check the tabs you want to group together.
3. Enter a group name, pick a color, and optionally set a deadline.
4. Click **Group Selected Tabs** — the tabs will be grouped in your browser.
5. If you set a deadline, a reminder will be scheduled based on your active mode.
6. To change your reminder mode, right-click the extension icon → **Options**, or go to `chrome://extensions` → Tab Manager → **Details** → **Extension options**.

---

## Key APIs Used

| API | What it does in this project |
|---|---|
| `chrome.tabs` | Query and manage open tabs |
| `chrome.tabGroups` | Create and update native tab groups with colors and titles |
| `chrome.alarms` | Schedule timed reminders that fire even when the popup is closed |
| `chrome.storage.local` | Persist user settings and group data across sessions |
| `chrome.notifications` | Show desktop notifications for reminders |
| `chrome.runtime.onMessage` | Communicate between the popup and the background service worker |

---

## Learning Notes

This project is built with **Manifest V3**, the current Chrome extension standard. A few things worth knowing as you work on it:

- **Service workers are not persistent.** They spin up when needed and go idle. Don't rely on global variables staying alive — use `chrome.storage` for anything that needs to persist.
- **The popup reloads every time it opens.** It has no memory between opens, so it fetches fresh data from storage and the tabs API each time.
- **Message passing** (`chrome.runtime.sendMessage`) is how the popup talks to the service worker. They run in separate contexts and can't call each other's functions directly.
- **All Chrome extension APIs are async.** Get comfortable with `async/await` — you'll use it everywhere.

---

## License

This is a personal learning project. Use it however you like.
