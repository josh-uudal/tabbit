# Tabbit

A browser extension for **saving groups of tabs** with color coding, deadlines,
adaptive reminders, and previews. Each group is *saved*: its tabs are snapshotted
and closed to free memory, then reopened on demand.

## Why Tabbit?

It is a problem for me to have a lot of open tabs in my browser, especially when
doing research or assignments. These tabs can look cluttered that I can't even
see the name of the tab. So, I created Tabbit as my personalized tab manager to
keep my tabs organized based on their category.

---

## Screenshots

<p align="center"><b>Expanded modal view</b></p>
<p align="center">
  <img src="docs/images/modal.webp" alt="Expanded modal view" width="820" />
</p>

<br />

<p align="center"><b>Popup — list view</b></p>
<p align="center">
  <img src="docs/images/popup1.webp" alt="Popup list view" width="360" />
</p>

<br />

<p align="center"><b>Popup — switcher view</b></p>
<p align="center">
  <img src="docs/images/popup2.webp" alt="Popup switcher view" width="560" />
</p>

---

## Features

- **Save tab groups** — pick from your open tabs (or save the whole window);
  Tabbit snapshots them, closes them, and keeps the group until you delete it.
- **Color coding & tags** — six group colors plus free-form, filterable tags.
- **Deadlines & adaptive reminders** — choose how many reminders fire (0–10) and
  a mode that decides *when* they land: **Procrastinator** (late),
  **Consistency** (even), or **Quick** (early). They fire as desktop
  notifications even while everything is closed.
- **Group-detail page** — a three-column view to edit the group, work through the
  tab list (notes, done checkboxes, reorder, open-in-new-tab), and see a reminder
  calendar and progress at a glance.
- **Two popup layouts** — a vertical **list** and a horizontal **switcher**, with
  selectable preview density (thumbnails → compact → minimal).
- **Previews** — pages are screenshotted as you browse and cached as small
  thumbnails (can be turned off to save storage).
- **Duplicate detection**, **auto-archive** of finished groups, and
  **export / import** backups.

---

## Installation

Tabbit isn't on the Chrome Web Store — it runs as an unpacked extension.

1. **Get the code** — download or clone this repo to a folder you'll keep
   (the browser loads it from disk, so don't delete it after installing):
   ```bash
   git clone https://github.com/josh-uudal/tabbit.git
   ```
2. **Check the icons**: make sure `icons/` contains `icon16.png`, `icon48.png`,
   and `icon128.png`. Any placeholders work (e.g. [favicon.io](https://favicon.io/)).
3. **Open the extensions page** in a Chromium browser:
   - Chrome: `chrome://extensions`
   - Brave: `brave://extensions`
   - Opera GX: `opera://extensions`
4. **Enable Developer mode** (toggle in the top-right corner).
5. **Click "Load unpacked"** and select the `tabbit` folder (the one containing
   `manifest.json`).
6. The **Tabbit** icon appears in your toolbar; pin it for easy access, then
   click it to open the popup.

After editing files, reload the extension from the extensions page to pick up
changes.

---

## Usage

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

## Documentation

For how Tabbit is built and how to work on it, see the `docs/` folder:

| Doc | What's in it |
|---|---|
| [`docs/PLAN.md`](./docs/PLAN.md) | The spec: decisions, data model, roadmap |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Tech stack, project structure, modules, data flow, APIs |
| [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) | Naming, code style, design system, and doc conventions |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) | What changed, version by version |

---

## License

A personal project. Use it however you like.
