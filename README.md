# Tabbit

A browser extension for **saving groups of tabs** with color coding, deadlines,
adaptive reminders, and previews. Each group is *saved*: its tabs are snapshotted
and closed to free memory, then reopened on demand.

Only need the groups? [Tabbit Lite](https://josh-uudal.github.io/tabbit-lite/) is the
simple version: one list, with no deadlines, reminders or notes.

## Installation

Tabbit isn't on the Chrome Web Store, so it runs as an unpacked extension.

1. [Download the latest tabbit.zip](https://github.com/josh-uudal/tabbit/releases/latest/download/tabbit.zip).
2. Unzip it into a folder you'll keep. The browser loads Tabbit from that folder.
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

**To save local files** (PDFs and documents opened from disk), open the
extension's own entry on the extensions page — *Details* — and turn on **Allow
access to file URLs**. Chromium withholds `file:///…` from extensions until you
do, so without it Tabbit can neither list an open local file nor reopen a saved
one.

---

## Why Tabbit?

It is a problem for me to have a lot of open tabs in my browser, especially when
doing research or assignments. These tabs can look cluttered that I can't even
see the name of the tab. So, I created Tabbit as my personalized tab manager to
keep my tabs organized based on their category.

---

## Features

- **Save a group.** Pick from your open tabs (or save the whole window); Tabbit
  snapshots them, closes them to free memory, and holds them until you delete the
  group.
- **Continue.** Reopens the next tab you haven't finished, instead of all of them.
- **Local files too.** PDFs and documents opened from disk (`file:///…`) save and
  reopen alongside web pages — see the note under *Installation*. Browser-internal
  pages (`chrome://`, extension pages) stay out, since they can't be reopened
  from a saved link.
- **Deadlines & adaptive reminders.** Choose how many fire (0–10) and the mode
  that decides *when* they land: **Procrastinator** (late), **Consistency**
  (even), or **Quick** (early). They fire even while everything is closed. Pick
  the deadline from a calendar with one-click times, or type it.
- **Board view.** Several groups side by side as columns you drag into any
  order. Fold one to a **spine** to park it without spending width; it keeps its
  place, paints its progress up its own height, and still takes dropped tabs.
- **Group-detail page.** A sidebar switches groups without leaving the page,
  **Ctrl/Cmd+K** searches across all of them, and selecting a tab opens a drawer
  with its preview, note, and actions.
- **Side panel** *(Chrome, Brave)*. Keep Tabbit open beside the page: every
  group as rows of tab icons or as a compact tree, with search. Drag a tab or a
  group onto *Done*, *Archive* or *Delete*. Groups sort themselves by deadline,
  or choose *View → My order* and drag them where you want. Turn it on under
  *Settings → Toolbar button*, or right-click the Tabbit icon → *Open side
  panel*.
- **The same actions everywhere.** Every group has a **⋯** menu (popup, side
  panel and group page) with pin, follow, archive, delete and the rest, and
  archiving or deleting can be undone.
- **Follow navigation** *(opt-in, per group)*. Keep browsing a tab you reopened
  and the saved link moves with you, down to the point on the page where you
  stopped. Same site only, with a one-click **Revert**.
- **Dark and light themes.** Dark by default; switch under *Settings → Theme*.

Plus: color coding and tags · two popup layouts at three densities · preview
thumbnails · recurring groups that untick themselves each cycle · duplicate
detection · auto-archive · export / import backups.

---

## Usage

1. Click the toolbar icon, then **New group**.
2. Tick the tabs to include (or **Select all** for the whole window), give the group a name, pick a color, and optionally
   set a deadline, reminder count, and mode.
3. Click **Save group**. The tabs are snapshotted and closed.
4. Click a group to open its **detail page** in a new tab; edit it, add notes,
   reorder, mark tabs done, or reopen them.
5. If you set a deadline, reminders schedule automatically and fire as
   notifications.

> Extensions can't capture `chrome://` or extension pages, so the tab picker and
> preview capture skip them.

---

## Screenshots

<p align="center"><b>Group-detail page</b></p>
<p align="center">
  <img src="docs/images/modal.webp" alt="Group-detail page" width="820" />
</p>

<br />

<p align="center"><b>Popup — list</b></p>
<p align="center">
  <img src="docs/images/popup1.webp" alt="Popup list layout" width="440" />
</p>

<br />

<p align="center"><b>Popup — switcher</b></p>
<p align="center">
  <img src="docs/images/popup2.webp" alt="Popup switcher layout" width="440" />
</p>

---

## What Tabbit can access

Loading an unpacked extension means trusting the code, so here is exactly what
it asks for. Every line is plain, unminified JavaScript in this repo. There is
no build step, so what you read is what runs.

| Permission | Why Tabbit needs it |
|---|---|
| `tabs` | Read the list of open tabs so you can pick which to save, and close/reopen them |
| `storage` | Keep your groups and settings on your machine |
| `alarms` | Schedule the reminders you set |
| `notifications` | Show those reminders when they fire |
| `scripting` | Record how far down a page you scrolled, so *Follow navigation* can reopen a tab where you left off |
| `sidePanel` | Show Tabbit in the browser's side panel |
| `contextMenus` | Add *Open side panel* to the Tabbit icon's right-click menu |
| `<all_urls>` | Screenshot the visible tab for preview thumbnails; Chrome requires access to every site to capture any site |

- **About that install prompt.** "Read and change all your data on all websites"
  is Chrome's wording for `<all_urls>`, which Tabbit uses for exactly one call:
  `captureVisibleTab`, in [`background/service-worker.js`](./background/service-worker.js).
  Turn preview capture off in the options page and everything else works unchanged.
- **Your data stays on your machine.** Groups and settings live in
  `chrome.storage.local`, thumbnails in a local IndexedDB. No account, no server,
  no analytics. The only way any of it leaves your machine is if you use
  **Export** in the options page.
- **No network requests at all.** The typeface is self-hosted under
  `assets/fonts/` and every icon is inline SVG. Load Tabbit with your network
  disconnected and it behaves identically.

---

## Releases

Each push to `main` publishes one [GitHub release](https://github.com/josh-uudal/tabbit/releases).
The ZIP contains the extension at the final commit. The notes list the commits in the push.
The source manifest sets the major and minor version. The Release workflow uses its run
number as the patch version in the ZIP and tag. Retry a failed run in GitHub Actions.

## License

MIT. See [LICENSE](./LICENSE), and use it however you like.
