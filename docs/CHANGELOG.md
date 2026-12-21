# Changelog

All notable changes to this project are recorded here.
Format follows [Keep a Changelog](https://keepachangelog.com/); this project
uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.5.2] - 2026-12-22

### Added
- **See which groups are pinned in the side panel.** Pinned groups show a small
  pin after their name, in both layouts.

### Changed
- **A clearer pin icon** in the group menus, matching the new marker.

## [0.5.1] - 2026-12-20

The side panel, light theme and updated group controls are now available in the
[installable ZIP](https://github.com/josh-uudal/tabbit/releases/tag/v0.5.1).
Each push to `main` publishes one release covering all its commits.

### Added
- **Side panel group order.** Choose *My order* in the panel's View menu, then
  drag a group by its name, press Alt + ↑ or ↓, or pick *Move up* or *Move
  down* in its **⋯** menu. While you drag, the group lifts off the list and the
  others slide apart to show where it will land. *By deadline* stays available,
  and your order is remembered for the next time you switch back.
- **A simpler side panel header.** Search, *View*, Settings and New group.
  *View* holds the layout (Icons or Tree) and the order.
- **Completed tabs in the side panel.** Both layouts start with each group's
  Done section collapsed. Search still finds completed tabs.
- **Light theme.** Settings has a new *Theme* choice: dark (the default) or
  light. Every open Tabbit page changes at once.
- **Tabbit says when it archives a group for you.** A group that is past its
  deadline with every tab done is still archived by itself, but the next time
  you open Tabbit a message names it, with a *Restore* button.
- **A calendar that matches Tabbit.** The button in a deadline field opens a
  themed calendar with one-click times. Picking a day sets the deadline to the
  end of that day until you choose a time. You can still type the date.
- **Tree lines in the side panel.** In the tree layout, a line joins each tab
  to its group.
- **See when your reminders will come.** A line from now to the deadline shows
  a dot for each reminder. In the new group form the dots move as you change
  the deadline, the number of reminders or the mode, so you can see the
  difference between Procrastinator, Consistency and Quick before saving. On a
  group's page the line replaces the small calendar above the list of times.
- **A timer circle beside every countdown.** It drains as the deadline nears,
  goes full red once a group is late, and fills green when every tab is done.
- **The tab under your pointer stands out.** In the popup and side panel, the
  icon you're pointing at gets a light ring and lifts slightly, and in the list a row gets a
  brighter fill and a bar on its left edge, so it's easy to find in a long list.
- **The side panel's details line shows more and is easier to read.** It is
  two lines now, like the popup's detailed rows: a tab's title over its site and
  when you last visited it, or a group's name over its progress and when it's due.
- **Tabbit in the side panel.** Tabbit can sit in the browser's side panel,
  beside the page you're on, and stay open while you switch tabs. Choose it
  under *Settings → Toolbar button*, or right-click the Tabbit icon and pick
  *Open side panel* (or press Alt+Shift+K; in a browser without a side
  panel the shortcut opens the popup). Works in Chrome 116+ and Brave. It shows every group at once,
  either as rows of tab icons (**+N** drops down the rest when a group has
  too many) or as a compact tree you open group by group, and it updates by
  itself when a group changes elsewhere. A line under the header shows what
  you're hovering: a tab's icon, title, site and whether it's next or done,
  or a group's name and count. Long titles are cut short, and the line never
  grows, so the list below stays put. Search in
  its header finds any saved tab. Nothing in it animates: changes show at
  once, and a tab you click glows in its group's colour (or, in the tree,
  says *Opened*) for a moment, then fades. Switching the toolbar button back to the popup
  closes an open side panel. Not in Opera GX, which has no side panel for
  extensions; there the icon keeps opening the popup.
- **Every group action, everywhere.** The popup, the side panel and the group
  page now offer the same actions under the same names, in the same order:
  *Add this tab*, *Pin*, *Follow navigation*, *Archive* (or *Restore*), *Open
  group page* and *Delete group*. Each surface has a **⋯** menu that lists
  them all: on the group page's header, at the end of a popup row's icons, and
  beside every group in the side panel (right-clicking a group's name there
  opens it too). Archived groups in the side panel are listed under their own
  *Archived* fold, drawn like the rest, and an archived group's page says
  *Archived* beside its name. Every menu works from the keyboard: the arrow
  keys move through it, and Esc closes it and puts you back where you were.
- **Drag to act.** In the side panel, drag a tab's icon (or tree line) or a
  whole group by its name, and the bottom of the panel turns into two large
  areas to drop it on. A tab offers *Done* and *Delete*; a group offers
  *Archive* (or *Restore*) and *Delete*. In the popup, a small bar with the
  same areas opens right under the tab tile you drag, in place of the old
  *Drop here to remove* bar.
- **A tab menu in the side panel.** Right-click a tab's icon (or press the menu
  key on it) for *Open*, *Mark done* and *Remove from group*.
- **Opening a tab answers back.** Clicking a tab tile presses it in, sweeps a
  wash in the group's colour across it, and swaps its meta line for *↗ Opened*
  for a moment. The tab still opens in the background, so you can open several
  in a row. With reduced motion only the *Opened* tag shows.
- **Follow navigation is one click away.** Every popup row and
  the switcher have it as an icon that turns amber when it's on, and the
  detail page shows it as a chip beside the summary line. Each saves the moment it's clicked, with *Undo* in a
  toast; turning it on says it starts with the next tab you open from the
  group. Before, it was settable only when creating a group or behind the
  detail page's settings panel and its *Save changes*.

### Removed
- **The popup's *Resume* and *Random* buttons.** The tabs are listed right
  above, so click the one you want. Both are still on the group page.
- **The popup's *Open all tabs* icon.** It's gone from the folded rows' hover
  tray and the switcher's header. An unfolded row's *Open all* button and the
  **O** key still open a whole group, as does the detail page's *Open all*.
- **The popup's *Continue* button.** The tabs sit right above it, so picking
  one is quicker than a button that picks for you. The detail
  page keeps its own *Continue*, and *Resume* and *Random* for collections.
- **The popup's *Save window* button.** The header now carries **New group**
  instead, which opens the create form with nothing ticked, in either layout —
  before, the board's only way to start a group was to take the whole window.
  *Select all* in the form still saves a window in one go, and the detail
  page keeps its own *Save this window*. The two-click confirm that guarded
  the preselected window went with it: every selection is now hand-picked,
  and the button already says how many tabs it will close.
- **The switcher's trailing + chip.** The header's *New group* does the
  same job in both layouts, so the chip row is back to holding only groups.
- **The keyboard hint under the board.** The keys themselves (↑↓ / j k, → ←,
  A, O) still work; the line spelling them out is gone.

### Changed
- **A smaller popup.** It's narrower, and each group takes a shorter row with
  its name on the left and its time on the right. When you point at a group,
  its buttons no longer cover its text. The switcher shows each tab on one
  line, with the site on the right.
- **Cleaner checkboxes.** They have a thinner border, a smoother tick and a
  clearer outline when you use the keyboard. In high contrast mode they use
  your system's own style.
- **Easier to read.** One typeface everywhere, Atkinson Hyperlegible Next,
  which is designed for legibility. Text is larger and brighter, finished and
  archived items are no longer faded until you can't read them, and keyboard
  focus rings are easy to see. The font is bundled, so nothing is fetched from
  the web.
- **Archive, delete and mark done can be undone.** Each shows a toast with
  *Undo* for six seconds. Deleting a group is now one click on the group page
  (no more *Confirm delete*); *Undo* brings it back where it was, its place on
  the board included.
- **The browser harness is served by `test/serve.py`**, which sends
  `Cache-Control: no-store`. Under `python -m http.server` Chrome kept running
  cached copies of `popup.js` / `modal.js` against freshly edited flows, which
  crashed the run on elements that didn't exist yet. A flow that throws is now
  reported as `FAIL` instead of leaving the page on *ready*, and the board's
  progress-segment check looks at its own column, so the modal flows pass on a
  narrow window too.
- **Toasts no longer cover anything, and can be closed.** In the popup and
  the side panel the toast (*Tab removed*, *Undo* and friends) is a strip
  along the bottom edge, and the list makes room for it while it's up, so no
  tab or button is ever hidden behind it. On the detail page it drops in over
  the header. It has an ×, and Escape closes it too; closing early keeps the
  change, same as letting it run out.
- **The detail page's follow switch saves on its own.** The one in the settings
  panel now writes immediately and stays in step with the header chip, and
  *Save changes* no longer touches following — so saving other fields can't
  quietly undo a toggle. The summary line drops "Follows navigation"; the chip
  says it.
- **A new look built around deadlines.** Warm black surfaces and an amber
  accent. Every group now has a status: *Overdue*, *Due soon* (under a day
  left), *On track* or *Done* (every tab done), shown with a countdown in
  plain words ("19h 17m", "2h late") in the group header, on each board column
  and on each popup row. Countdowns tick live, so a deadline passing while you
  watch changes to Overdue without a reload.
- **The popup lists groups by deadline.** The list layout now shows one row per
  group: *Deadlines* (soonest first, finished ones last) with a
  countdown and status, then *Collections* with how long since you last
  visited (*Idle* after 30 days). Each row says what is next and unfolds in
  place to its tabs plus *Open all* and *+ This tab*. Folded,
  a row's actions (add current tab, pin, archive, open all, expand view)
  float in on hover or focus; unfolded, pin, archive and expand view sit at
  the end of its button bar instead, so no action is offered twice. Pick **comfortable** or **compact** rows from the view menu, and
  drive it from the keyboard: ↑↓ or j/k to move, → / ← to unfold and fold,
  A to add the current tab, O to open everything. *New group* is now the
  header's primary button;
  countdowns keep ticking while the popup is open. New toolbar icons to match.
- **The group page puts the deadline first.** The header puts a
  large countdown and status on the right, with the exact time
  ("Due Sat 3 Oct, 08:00") above it. Progress — in the header and on each
  board column — is one segment per tab in the group's colour. The tab list
  gains a *table* density, now the default: numbered rows with when each
  tab was saved and whether it is *Next*, *Queued* or *Done*. Thumbnails,
  compact and minimal are still one click round the density toggle.
- **The sidebar splits Deadlines from Collections.** Groups with a deadline are
  listed soonest first with a compact countdown; groups without one follow
  under *Collections*.
- **One type scale.** Every font size comes from eight tokens instead of
  twelve ad-hoc sizes.
- The `yellow` group colour now renders cyan, so it can't be mistaken for the
  amber "due soon" status.

### Fixed
- **Restored groups stay restored.** Bringing back a group that was past its
  deadline and all done no longer sees it archived again within the hour.
- A change you make while Tabbit is archiving or resetting groups in the
  background is no longer lost.
- The group page's table hides finished tabs while *Done* is folded, and an
  empty filter no longer shows a clear button.
- The two cards on the settings page no longer sit edge to edge.
- The group page and settings fit narrow windows, and the new group form keeps
  its Save button in view.
- In the side panel's tree, the **+** that adds the current tab shows when you
  point at a group or reach it with the keyboard.
- In the light theme, the side panel row under your pointer is easy to read.
- A tab you click in the side panel no longer stays highlighted after you move
  the pointer away.

### Added
- **Collections: groups without a deadline get their own clock.** Instead of
  a countdown, the header counts since your last visit (marked *Idle*
  after 30 days). Each tab says where you left off — the chapter or episode
  from the page a followed tab moved on to, how far down the page you
  scrolled, or the first line of your note — and when you last went. *Resume*
  picks up the tab you were last in; *Open a random one* dips in anywhere.
  Bookmark collections get a *Rediscover* shelf of tabs you haven't opened in
  a month. New sorts: *Last visited* and *Longest unvisited*. The rail and
  popup show each collection's last visit, and a popup row names the tab you
  were last in.
- **Faster tab removal on the detail page.** Two ways besides the drawer's
  Remove button, both with the same undo toast:
  - **Delete / Backspace** removes the selected tab. Ignored while typing in a
    field (the note, search, tags), inside the palette or add-links dialog,
    and on the board.
  - **Drag to remove.** Dragging a tab card shows a *Drop here to remove* zone
    at the bottom of the page; drop the card on it.
- **Board row density.** The density button in the toolbar now means the board
  when the board is showing: **comfortable → compact → minimal**, cycling the
  same way the tab list's own density does. The steps take back padding first
  and then the favicon, because a column is a fixed 300 px in a sideways
  scroll — density there buys rows on screen, not detail per row. Stored
  separately from `modalTabStyle`: a 300 px column and a full-width card list
  want different answers.
- **Folded columns do more than hold a place.**
  - **A spine paints its own progress**, filling up its height in the group's
    colour. `3/12` rotated ninety degrees is something you decode.
  - **Hovering a spine peeks at what it holds** — the group's name, its count,
    and the first few undone tabs — so you can check a folded column without
    unfolding it. Click-through and positioned against the viewport, since the
    board clips its own overflow.
  - **A spine accepts tabs dragged from another column**, and files them into
    that group. The one way tabs cross groups on the board, so parking a group
    doesn't stop you filing into it; it lands above the group's done tabs and
    comes with an **Undo**, because a drag that ends one spine over is easy to
    do by accident.
- **Fold all / Unfold all**, next to *Add group*. Folding was a click per
  column in both directions; parking the whole board and getting it back are
  each one click now.
- **The board fits a narrow window.** Under 720 px the board becomes an
  accordion — one full-width column, the rest spines — instead of a sideways
  scroll through 300 px columns that don't fit. Which column is open lives in
  localStorage, not in `boardCollapsedIds`: it describes the window, not the
  arrangement, so widening gives back the board you had.

### Fixed
- **The board kept showing controls it had told to leave.** `.col-add-btn`
  declares `display: flex`, which beats the `[hidden]` attribute the board sets
  on it — so **Add tabs** stayed on screen there, and fired against whichever
  group the page had been opened on rather than any column in front of you. The
  same class-beats-attribute fix the stylesheet already carries for
  `.head-status`, `.tabs-search` and `.tabs-stack`.
- **The browser tab was named after a group while showing the board.**
  `document.title` was set from the open group on every render and never
  revisited, so the tab strip read *"Reading list · Tabbit"* over a board of
  five groups. The title is now decided where the heading already is — with the
  board, it reads *"Board · Tabbit"*.
- **Follow navigation dropped updates on fast-moving sites.** One page change
  fires `tabs.onUpdated` up to three times — URL, then title, then `complete` —
  and each ran the same handler: read the group, edit it, write the whole thing
  back. Two runs overlapping meant the second had read before the first wrote,
  so it stored a copy without the new URL. The group stayed on the page you came
  from while its title updated to the page you were on. Worst on SPAs like
  Udemy, where the URL and title land in the same tick, and intermittent enough
  to look like the feature simply not working.
  - New `updateGroup(id, mutate)` in `lib/storage.js` does the read, the edit,
    and the write inside one lock. Locking `upsertGroup` alone does *not* fix
    this — both callers still read before either writes — which is the bug
    `test/concurrent-writes.test.mjs` keeps pinned.
  - The lock is `navigator.locks`, not a module-level promise chain, because the
    racing writers are in different contexts: the service worker, the popup, and
    the detail page. Extension contexts share an origin, so one named lock covers
    all three. Node has no Web Locks, so there is a single-context fallback for
    the tests.
  - `saveScrollPosition` moved to the same API; scroll reports arrive while the
    follow handler may be mid-write on the same group.

### Changed
- **Fonts are self-hosted; Tabbit now makes no network requests at all.** The
  stylesheet used to pull Geist from Google Fonts, so every popup open announced
  itself to a third party and the type fell back when offline. Both faces now
  live in `assets/fonts/`. They are variable fonts, so one file per subset covers
  every weight — 92 KB on disk, ~52 KB loaded for English, since `unicode-range`
  keeps the latin-ext files unfetched until a glyph needs them.

### Added
- **MIT `LICENSE`.** "Use it however you like" in a README has no legal effect —
  with no licence file, default copyright reserves all rights and nobody can
  legally fork it.
- **A `.gitignore`**, covering local agent state and `*.tmp.html` scratch files.
- **A "What Tabbit can access" section in the README**, explaining every
  permission and, in particular, why `<all_urls>` makes Chrome say *"Read and
  change all your data on all websites"* when it is used for one
  `captureVisibleTab` call.

## [0.5.0] — The board, follow navigation, and recurring groups

### Added
- **The Board — your groups as columns, on their own page.** A permanent
  **Board** entry sits above "Groups" in the sidebar: the board holds an
  arrangement you built, so it is a place in the rail rather than a display
  option in a toolbar. Columns are 300 px, as tall as their contents up to the
  window, each scrolling its own tabs, and the board scrolls **sideways** — so
  adding a group costs width you can scroll to instead of pushing every other
  column down a row.
  - **Drag a group in from the rail, and drag its column back onto the rail to
    take it off** — the same gesture in both directions. The ✕ on a column stays
    for keyboard reach, and **Add group** covers the case where the rail is
    scrolled away. Groups already up are **marked in the rail** and can't be
    dragged in twice.
  - **Rearrange columns by dragging their headers.** Dropping on a column's left
    or right half places it there; dropping on empty board space appends.
  - **Reorder tabs inside a column** by a grip that appears on row hover, or
    ↑/↓ once it has focus. It writes the group's real tab order, so the list
    view and the popup see the same sequence. Tabs stay in their own group —
    the board arranges groups, it doesn't move tabs between them.
  - **Ticking a tab sinks it to the bottom of its column** and remembers where
    it came from, so unticking puts it back in the slot you had it in.
  - **Columns fold to a spine** (chevron in the header), keeping a group's place
    in the order without spending width, and each header can **add tabs**
    straight into its group.
  - **Done tabs fold into a block at the foot of a column**, collapsed by
    default and remembered per column. The block only exists when the group
    actually has something finished — an empty "0 done" row would be a
    permanent reminder of nothing.
  - **The board carries nothing that describes a single group.** The group's
    settings panel (deadline, reminders, tags) and the pinned tab-detail panel
    now step aside on the board along with the status bars and per-group
    actions — the panel was holding 400 px open for a "select a tab" the board
    can never satisfy. Both come back when you open a group.
- **Adding tabs is a picker, not a URL field.** The "+" — in the toolbar and in
  every board column header — now opens a dialog listing **the tabs you have
  open right now**, across every window, to tick and add in one go, with a
  paste-a-link row above it. The old inline quick-add assumed the link was
  already in your clipboard; most of the time the page is simply already open.
  - Pages that can't be reopened from a saved link (`chrome://`, extension
    pages, this page) are left out rather than offered and broken.
  - Tabs the group already holds are **shown but marked and un-tickable**, so
    the same page can't be added twice by accident.
  - **Select all** ticks only what's addable. The chosen tabs are **left open**
    in the browser — this is "keep this too", not "put this away"; closing them
    is what Save this window is for.
  - Pasting keeps the dialog open so several links can go in one after another,
    and a pasted link that matches an open tab immediately marks that row.
  - The arrangement persists as `boardGroupIds` + `boardCollapsedIds` — an
    **ordered list, not coordinates**. Order survives a window resize; positions
    don't. Ids of deleted groups are pruned on render.
  - The board isn't about one group, so the group's identity, status bars,
    settings panel and per-group actions step aside while it's showing; the
    title reads "Board" with a column count and nothing in the rail claims to be
    the current group. Picking a group in the rail returns to it in List.
  - Repainting the board **keeps every column's scroll position** and the
    board's own — ticking something halfway down a long column no longer snaps
    it back to the top.
  - Below 720 px the rail is hidden, so the board gets an **icon in the header**
    that switches to it and back.
- **Fixed: the single-group tab list was laid out underneath the board.**
  `.tabs-stack` sets its own `display`, which overrode the `hidden` attribute,
  so the board was squeezed into whatever height the invisible list left it.
- **Group sidebar on the detail page** — a 224 px rail listing every group
  (pinned first, archived tucked underneath) with the open one highlighted and
  its done count beside it. Clicking switches groups **in place**: no second
  browser tab, no trip back to the popup. The URL is rewritten with
  `history.replaceState`, so refreshing or bookmarking still lands correctly.
  Collapsible from the header and remembered; hidden below 720 px.
- **Ctrl/Cmd+K searches every group** — a command palette over the detail page
  matching tab titles, hosts, URLs and notes across all groups, plus group names.
  Results are ranked by where the match landed (title prefix beats title beats
  host beats URL beats note) so the obvious hit is under the cursor. ↑/↓ to move,
  ↵ to open a tab or jump to a group, Esc to close; opening with an empty query
  lists the groups, so it doubles as a switcher. Also reachable from the search
  icon in the header.
- **Deleting a group now lands on another one** instead of closing the page —
  there's somewhere to go now that the sidebar exists.
- **New group** and **Save this window** in the sidebar, above the group list.
  Both were popup-only, so the detail page previously had no way to create
  anything at all. New group makes an empty group, switches to it and opens the
  rename input; Save this window snapshots every ordinary tab in the window and
  closes them — the detail page itself survives, since the http(s) filter skips
  extension pages. Both pick a colour no existing group is using.
- A **search field** at the top of the sidebar opens the palette, with the
  shortcut spelled for the platform (⌘K / Ctrl K). Together with the two actions
  it also gives the rail a top block, so a short group list no longer sits
  crammed against the top of a full-height panel. (The duplicate search icon in
  the detail-page header was dropped — the rail and Ctrl/Cmd+K are enough.)
- **Archived groups fold away in the sidebar** behind a count and chevron,
  collapsed by default and remembered. It opens itself when the group you're
  looking at is archived, so the page always appears in its own list.
- The sidebar is **254 px** (was 224), giving long group names more room.
- **Continue was removed from the popup.** It stays on the detail page, where
  working through a group actually happens; in the popup it was a fifth icon
  competing with pin, archive, open-all and expand.
- **The detail panel can be pinned open** as a real column instead of overlaying
  the list — the same drawer, holding still. Pinned it loses its scrim and close
  button, keeps a "select a tab" empty state, and stops stealing focus on every
  card click. Remembered. Below 900 px the preference is kept but ignored, since
  a 400 px column would squeeze the list to one cramped column; the pin button
  says so.
- **Done starts collapsed** and both section headers now render even at zero,
  because they are drop targets: **drag a tab card onto "In progress" or "Done"
  to change its state**. Every card is a drag source now (done ones included);
  only in-progress cards in manual order accept a drop for reordering. This is
  the one gesture worth taking from kanban — without giving Done a permanent
  half of the page.
- **Continue** — opens the next tab you haven't finished instead of all of them,
  from the detail-page header and from every group in the popup. For a group you
  work through in order this is the action you actually want; Open all is
  demoted to secondary. Disabled with an explanation when everything is ticked.
- **Recurring groups** — a group can repeat **daily / weekly / monthly**, which
  unticks every tab when the period elapses, rolls the deadline forward past
  now, and reschedules its reminders. Recurring groups **never auto-archive** —
  fully done means this cycle is done, not that the group is finished. Set from
  the detail page's settings panel; new `repeat` / `lastResetAt` fields. Monthly
  clamps to the last day of short months, so a group anchored on the 31st
  doesn't creep forward through the year.
- **Scroll position is remembered** for groups that follow navigation — reopening
  a tab puts you back where you stopped reading, not at the top. A debounced
  reporter is injected into followed tabs (`scripting` permission) and reports on
  scroll and on `pagehide`; the position is restored once per open, only when the
  page is still the one that was saved, and reset to the top whenever following
  moves the tab to a new page. New `SavedTab.scrollY`.
- `test/recurrence.test.mjs` — 22 assertions covering the recurrence maths,
  next-undone lookup, and the recurring/auto-archive interaction. Run with
  `node test/recurrence.test.mjs`.
- **Follow navigation** — an opt-in, per-group toggle (modal Edit panel and the
  popup create form). With it on, reopening a tab and browsing on rewrites that
  saved tab's link, so a group remembers the chapter/page you reached instead of
  the one you started from. Same-host http(s) navigations only. New
  `TabGroup.followNavigation` and `SavedTab.originalUrl` / `originalTitle` /
  `syncedAt` fields (back-filled by `normalizeGroup`).
  - Every change is reversible: the detail pane shows "Followed … · originally
    <url>" with a **Revert** button, itself undoable via toast. Tab cards read
    "Followed 5m ago" in place of "Opened".
  - New `lib/tracking.js` — the browser-tab → saved-tab map, held in
    `chrome.storage.session` so it survives worker restarts but dies with the
    browser, like the tab ids it keys on.
  - New `TRACK_TABS` message: the UI opens tabs itself (as it always has) and
    *reports* them to the worker, and only for a group that follows. Opening a
    tab therefore never depends on the worker being awake or up to date — a
    dropped message costs that group its following until the next open, nothing
    more.
  - Followed pages are pinned in the preview cache as they're captured; the page
    left behind is unpinned so it ages out normally.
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
- New settings: `popupLayout`, `previewStyle`, `capturePreviews`,
  `modalTabStyle`. (`modalTwoColumn` was added and retired in the same unreleased
  cycle — the detail page's column count now comes from the window width.)
- **A browser test harness.** `test/harness.html` mounts a **shipped** surface —
  it fetches `popup/popup.html` or `modal/modal.html` and imports the real
  `popup.js` / `modal.js` — against a fake `chrome.*` (`test/mock-chrome.js`),
  so nothing about the page under test is a copy that can drift. Storage is
  in-memory; calls that would create tabs, close them, or message the worker are
  recorded instead of performed, and the assertions read that log. Serve the
  folder and open `harness.html?surface=popup&run=1`; the title becomes
  `PASS n` / `FAIL n`. See PLAN → Testing. This is what caught both CSS bugs
  below — each is valid CSS and valid JS, and wrong only once they meet.

### Changed
- **Both popup layouts can now do the same things to a group.** List view had
  *open all* and the switcher did not; the switcher had *add current tab* and
  list view did not — so the layout that shows every group at once, and makes
  picking a target easiest, was the one that could not add a tab to one. Reaching
  the detail page was worse: a labelled **Expand view** button in the switcher,
  and in list view an unmarked click target on the group's name that nothing
  advertised. All five actions now come from one builder in a fixed order, so
  neither layout can quietly drift from the other, and the harness asserts the
  two rows match.
  - **The list card's actions are hover furniture**, revealed on hover or
    focus-within — five icons per card times every group is a wall of buttons
    nobody reads, which is the same call the board's columns already made. They
    hold their width while hidden so revealing them shifts nothing, and
    `pointer-events` goes with the opacity so a resting card carries no invisible
    click targets. The caret stays outside the tray: it is the collapse control,
    part of the resting state.
  - **The switcher keeps its actions on show** — one group, no repetition to
    quieten — and keeps the labelled Expand button it can afford. Same icon, same
    tooltip, same last position as the list card's icon-only one.
  - *Not unified:* the collapse caret stays list-only. The switcher's chip row is
    already the collapse mechanism — every group but one is folded to a chip — so
    a caret there would fold the only thing on screen.
- **Checkboxes read as a well that floods, rather than a square that flips.**
  Unticked is a recess — a background gradient, not an inset shadow, because
  `box-shadow` on `.check` belongs to the focus ring and to the tab card's accent
  halo. Ticking grows the accent out of the centre and lands the tick just behind
  it. The tick moved off `:checked::after` to a permanently present `::after`
  scaled to zero: a pseudo-element created by `:checked` has no start state, so it
  popped in fully formed. Honours `prefers-reduced-motion`.
- **The popup's create form uses the same controls as the detail page.** Reminder
  count is the themed stepper (±, clamped 0–10, buttons disabling at the bounds)
  instead of a native `<input type="number">`, whose spin buttons render
  light-on-dark. The mode picker stacks vertically with the same dot markers, so
  "Procrastinator" has room instead of being squeezed into a third of a row. The
  field also stopped being a `<label>` — it now holds buttons, and a label would
  forward their clicks to itself.
- **The detail page is now the tab list.** The permanent 260 px Edit column and
  360 px detail column are gone — together they had held ~48 % of the window for
  settings you set once and one tab's metadata. Now:
  - The **group name is click-to-rename** in the header and the **colour dot is a
    popover** that applies immediately, so neither needs a form field.
  - Deadline / reminders / mode / tags / follow collapse into a **one-line
    summary** ("Due 8 Aug · 3 reminders · Consistency · #manga") that **expands
    into a full-width settings panel** carrying the form, the reminder calendar,
    and the stats. Calendar and stats still render lazily.
  - The selected tab's detail is a **drawer** over the list (Escape, the scrim, or
    its close button dismiss it) instead of a permanently-reserved column. Hover
    preview is gone with it — opening a tab's detail is now an explicit click.
  - Tab cards flow into an **auto-filling grid** across the full width (3 columns
    at 1280 px, where the old middle column fit one), which **retires the
    `modalTwoColumn` setting** — column count follows the window.
  - The **sticky dock is gone**: progress and time-left moved beside the group
    name, **Open all** is a header button, and **Delete group** moved into a `⋯`
    menu with pin and mark-all — it no longer sits under the cursor all day.
- **Both popup layouts render at one width.** List and switcher are both still
  there, but the popup **no longer resizes itself 380 ↔ 560 px** when you toggle —
  the window used to jump under the cursor. List is now the default.
- **List view shows tabs, not thumbnails.** Every group card lists *all* of its
  tabs as dense rows (two columns at 560 px, ~16 visible without scrolling), so a
  tab can be found and opened without opening the detail page. The old
  five-thumbnail preview strip is gone — when you already know the pages, a strip
  of tiny screenshots is the least useful thing the space could hold. Cards
  **collapse individually** (remembered) for groups with a lot of tabs.
- **One View control replaces the layout toggle and the density cycle button.**
  A single header button reads the current state ("List · Minimal") and opens a
  popover with both axes — **Layout** (List / Switcher) and **Density**
  (Thumbnails / Compact / Minimal) — each option labelled, described, and ticked
  when live. Nothing cycles, so no click is a guess about what comes next.
- **Minimal density is back in the popup** — favicon + title on one line, host
  and last-active in the row's tooltip. Rows are **20 px against compact's 41 px**;
  a 12-tab group renders 184 px instead of 308 px. It had been dropped when popup
  density briefly became automatic; deriving density from the tab count was the
  wrong call, since it can't know whether you already recognise the pages.
  Density now applies to both layouts and persists (`previewStyle`), and the
  layout choice moved from `localStorage` into settings (`popupLayout`).
- The cache readout left the popup header; it already lives in Options.
- The tag filter and the collapsible **Archived** section are now shared by both
  layouts (cards in list, chips in switcher), and archived groups are selectable
  with **Restore** in place of Archive.
- **Readability pass — text contrast now meets WCAG AA everywhere.** Two tokens
  were set too dark and were applied ~90 times, so whole panels were unreadable:
  `--text-tertiary` `#6B6B75` → `#8A8A94` (3.2–3.7:1 → 4.9–5.7:1) and
  `--text-faint` `#4A4A52` → `#6E6E78` (1.6–2.2:1 → 3.3–3.9:1). New
  `--accent-text` `#8B8DF7` for accent-colored *text* (3.7:1 → 5.7:1); `--accent`
  stays the fill color. Worst cases fixed: the reminder calendar's weekday
  headers (2.06:1 at 9px — now 5.29:1 at 10.5px), the drag handle (1.89:1),
  "No deadline" on group cards, empty states, the detail-pane URL, and tab-card
  metadata on a *selected* card, which the accent tint had pushed to 2.54:1 —
  the focused row was the hardest one to read.
- `--text-faint` is now decoration-only by policy (separators, placeholders,
  disabled marks); everything that was words moved to `--text-tertiary`.
- **`.switch` moved into `tokens.css`** — it had been copy-pasted into the
  popup, modal, and options stylesheets. Surfaces now override only its size.
- **Color swatches are `<button>`s** with `aria-pressed` and a focus ring, in
  both the popup and the modal; they were unfocusable `<div>`s.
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
- **The board kept showing another group's progress and deadline.** The status
  bars are hidden in JS when the board opens, but `.head-status` carries
  `display: flex`, which outranks the `[hidden]` attribute — so the bars stayed
  up, describing whichever group was last open while the board claimed not to be
  about any one group. The tab filter leaked the same way. Both now have the
  `[hidden] { display: none }` guard the duplicate banner already had.
- **Every checkbox was the same size.** The per-surface rules — the tab card's
  26 px "primary action" box, the board's 15 px, the add-links dialog's 16 px —
  are written as `.tab-card .check`, which loses on specificity to the base
  `input[type="checkbox"].check` in `tokens.css`. None of them had ever applied;
  the whole app was rendering the base 16 px box. The selectors are now
  qualified so they win, and the compact-density rule with them.

- **A new user could not create their first group.** `openCreateView()` had two
  callers: **Save window**, and the trailing **+** chip — and the + chip is built
  only by the switcher. Since the popup opens in **List** by default, first run
  offered exactly one way in, and that one snapshots and *closes* every tab in
  the window. Switching to the switcher didn't help: its "nothing to show" guard
  returns before the + chip is appended, so the one general-purpose create
  control was suppressed precisely in the empty state that needed it. There is
  no context menu and no keyboard command, and the detail page's own "New group"
  needs an existing group to open — so the extension was unusable from a cold
  start.
  - **The empty state now carries the action** instead of describing one: a
    primary **New group** button, with copy that states the consequence (the
    tabs you pick close once saved) and points at Save window as the bulk
    alternative. It renders in both layouts, so neither can strand a new user.
  - The old copy read "use + to pick tabs for a new group" — naming a control
    that was on screen in neither layout. Rewritten.
- **The popup's tab picker offered pages it could never restore.** It filtered
  only `chrome-extension://`, so `chrome://` pages were selectable — and saving
  one closed the tab to store a link that cannot be reopened. Now `https?:` only,
  matching the detail page's add-tab picker. When that leaves nothing to pick
  (a fresh profile sitting on the new-tab page), the picker says so rather than
  showing an empty box and bouncing the user off "Select at least one tab."
- **The View popover was cut off in the popup.** `.app` is the popup's only
  scroll container, which also makes it the clipping box for the absolutely
  positioned menu inside it — and an absolute element adds nothing to the
  document, so the popup window never grew to reveal the rest. With one saved
  group `.app` measured 140 px against the popover's 299 px, leaving **208 px of
  the menu clipped**: Density was unreachable. Opening a popover now reserves a
  measured `min-height` on `.app`, which grows the document and lets the window
  resize to fit; closing it releases the reservation, so the popup still sizes
  to its list. The reservation deliberately ignores scroll position — the header
  is sticky, so the menu sits a fixed distance below `.app`'s top however far
  the list is scrolled, and folding scroll in would push a long list's popup
  past its 580 px ceiling (`min-height` wins over `max-height`).
- `.group-progress` referenced `--text-dim`, a token that has never existed
  (harmless only because `.group-meta span` beat it on specificity). Removed.
- Dead popup rules left over from the 0.3.0 inline-expand removal:
  `.detail-actions`, `.btn-openall`, `.btn-delete`.
- `.icon-btn.active` → `.icon-btn.is-active`, matching every other state class.
- The popup's `.field-row .field` never reset its bottom margin the way the
  modal's does, adding 16px under the Reminders/Mode row.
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

### Removed (unreleased)
- The popup's five-thumbnail **preview strip** (list-view cards now show the tab
  rows themselves) and its **cache readout**.
- The detail page's **left tab bar** (Edit / Info), **two-column toggle**,
  **sticky dock**, and **hover-to-preview**.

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
