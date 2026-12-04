# Consistent group actions, and drag-to-act in the side panel

**Status:** approach agreed 2026-12-04 (drop bar shown only while dragging);
reviewed by a builder; awaiting approval of this doc.

## Why

The owner was on the group page, then in the side panel, wanting to archive a
group, and couldn't find how. They could see an "Archived" list in the
sidebar but there was no way to put a group into it from where they were.
The cause is bigger than one button: each surface has grown its own set of
group actions, and they don't match.

| Action | Popup | Side panel | Group page |
|---|---|---|---|
| Archive / restore | hover icon | — | — |
| Pin | hover icon | — | ⋯ menu |
| Delete | — | — | ⋯ menu (click twice) |
| Follow navigation | hover icon | — | chip |
| Add current tab | hover icon | + | (has its own *Add tabs*) |

The owner asked for two things:

1. **The same actions on every surface** (popup, side panel, group page).
2. **Drag in the side panel:** drag a site icon or a whole group onto drop
   areas to act on it. An icon can be dropped on *Done* or *Delete*; a group
   on *Archive* or *Delete*.

## Goals

- Every group action can be found on every surface where it makes sense, under
  the same name, icon and order.
- Archive is never more than one obvious step away from a group, wherever you
  are looking at it.
- In the side panel, dragging a tab icon or a group shows a drop bar at the
  bottom with **Done · Archive · Delete**; dropping does the action.
- Every destructive or hiding action (archive, delete, remove tab) can be undone
  from a toast, the way removing a tab already can.

## Non-goals

- Dragging whole groups in the popup or on the group page. (Popup tab tiles
  already drag to a remove bar; they get the new bar too, see below. Groups on
  the group page's board already drag to rearrange and that stays as is.)
- Changing auto-archiving or adding a notice when it happens. Worth doing,
  tracked as a separate follow-up.
- New actions. This is about where existing ones live, plus Delete reaching
  the popup and panel.
- Dragging tabs between groups in the side panel.

## Anti-goals (a failure even if it works)

- An action appears on one surface and is still missing on another.
- Starting a drag in the panel opens the tab or the group (the click fires).
- Something gets deleted by a slip of the mouse with no way back.
- The drop bar shows up while you're not dragging, or stays stuck after a
  drag ends (dropped outside, Esc, dropped on another window).
- The panel's icon rows shift or reflow when a drag starts.
- The popup or panel gets slower to open.

## Approaches considered (for the drop areas)

1. **A bar that slides up only while dragging (chosen).** It covers the footer
   and takes no space otherwise. It grows out of the popup's existing *Drop here
   to remove* bar (`#p-trash`), which the popup and side panel already share.
2. **An always-visible dock at the bottom.** Easy to discover, but it costs
   ~40px of a panel built to be dense, for something used now and then.
3. **Areas that take over the header while dragging.** A long drag from lower
   rows, and it covers search and the clock.

Picked 1. Because it's hidden until you drag, discovery comes from the hover
line and the ⋯ menu (below).

## Part 1: one set of group actions

### The set, in this order

| # | Action | Label | Shown when |
|---|---|---|---|
| 1 | Add current tab | *Add this tab* | not on the group page (it has *Add tabs*) |
| 2 | Pin / unpin | *Pin* / *Unpin* | group isn't archived |
| 3 | Follow navigation | *Follow navigation* / *Stop following* | always |
| 4 | Archive / restore | *Archive* / *Restore* | always |
| 5 | Open group page | *Open group page* | not on the group page itself |
| — | divider | | |
| 6 | Delete | *Delete group* (danger colour) | always |

Group-page-only items (*Mark all done*) stay in the group page's menu, after
the shared ones and before the divider.

**One source of truth.** The list (id, label for each state, icon, when it
applies, which surfaces) lives in one shared module, and every surface builds
its menu and icons from it. The archive, restore and delete *behaviour* (clear
or reschedule reminders, unpin previews, Undo) also lives there, so the three
surfaces can't behave differently. Today `setArchived` is in `popup.js` and
`removeGroup` is in `modal.js`; both move.

### Where each surface shows it

- **Group page:** the ⋯ menu (`#m-menu`) lists the full set above. The Follow
  chip stays too. An archived group's page shows a small *Archived* flap
  next to the title, and its menu says *Restore*.
- **Side panel:** every group gets a **⋯** button on its name line (both the
  icon and tree layouts). It's visible on hover and keyboard focus, and always
  visible on the archived rows. Right-clicking a group name opens the same
  menu. Today's **+** button stays as a shortcut.
  *Call made in review:* the panel's archived section is today drawn by
  `popup.js` as popup board rows. It moves into `panel.js` and is drawn in
  the panel's own layout (icon rows or tree, whichever is chosen), folded
  under *Archived · N* as now, with its actions coming through
  `PanelContext`. That way archived groups look, menu and drag like every
  other panel group. The popup's archived section is unchanged.
- **Side panel tabs:** right-clicking a tab icon (or a tree tab line), or
  pressing the context-menu key / Shift+F10 on it, opens a small tab menu:
  *Open*, *Mark done* / *Mark not done*, *Remove from group*. *Call made in
  review:* without it, done and remove would be drag-only in the icon layout,
  because the icons only open the tab. The tree's existing done and remove
  buttons stay.
- **Popup:** each row's hover icons stay as quick shortcuts (add, pin, follow,
  archive, expand), and a **⋯** at the end of the tray opens the full labelled
  menu, which is the only place Delete appears in the popup. An unfolded row's
  button bar gets the same ⋯. The switcher's action row gets it too.

The ⋯ menu is the same component everywhere: a list of labelled items with
icons, opened by click, Enter or Space, closed by Esc or a click outside,
arrow keys to move, Enter to pick. It's wide enough that labels never cut off
in the panel at its narrowest.

### What each action does (now the same everywhere)

- **Archive:** sets `archived`, `archivedAt`, unpins, clears reminders (as
  `setArchived` does today). Toast: *Archived "Name"* with **Undo**, which
  restores it (and its pinned state).
- **Restore:** as today: reschedules reminders if the deadline is still ahead.
  Toast: *Restored "Name"*.
- **Delete:** deletes at once and shows *Deleted "Name"* with **Undo** for six
  seconds. Undo puts the group back as it was: the same record (same id, same
  position in storage order), its place on the group page's board
  (`settings.boardGroupIds`, and `boardCollapsedIds` if it was folded), and its
  reminders rescheduled if the deadline is still ahead. Previews are unpinned
  only when the toast expires, as removing a tab already does.
  *Call made in review:* it's a hard delete plus a snapshot, not a soft delete
  committed when the toast expires. The popup closes as soon as you click
  away, so an expiry might never run and a "deleted" group would come back.
  Follow-navigation tracking of browser tabs that were open from the group
  isn't restored. It starts again the next time a tab is opened from the
  group.
  This replaces the group page's "click Delete twice" arming, so delete works
  the same everywhere.
- On the group page, deleting or archiving the open group moves you to the
  next group (as delete already does), and the toast there carries the Undo.

## Part 2: drag to act in the side panel

### What you can drag

- **A tab:** any site icon in the icon layout (including icons inside the
  **+N** dropdown) or any tab line in the tree layout.
- **A group:** by its name line (name or colour bar), in either layout,
  including archived groups in the archived section.

A press-and-release without movement is still a click (open the tab or the
group page), as now.

### The drop bar

When a drag starts, the bar slides up over the footer with three areas:

```
│ ▌Research      4/7   +02:15 │
│  ◉ ◉ ◌ ◌ ◌                  │
├─────────────────────────────┤
│ ✓ Done │ ▣ Archive │ 🗑 Delete │
└─────────────────────────────┘
```

| Dragging | Done | Archive | Delete |
|---|---|---|---|
| a tab not yet done | ticks it off | greyed, refuses the drop | removes it from the group |
| a tab already done | reads *Not done*, unticks it | greyed | removes it |
| a group | greyed | archives it | deletes it |
| an archived group | greyed | reads *Restore*, restores it | deletes it |

- The area under the pointer lights up in its colour: Done in on-time green,
  Archive in the amber accent, Delete in delayed red (existing tokens).
  Greyed areas don't light up and show the not-allowed cursor.
- Every drop shows the same toast, with Undo, as the matching menu action.
- The bar hides on drop, on drag end anywhere, and on Esc.
- Nothing in the panel animates (existing rule), so the bar appears and
  disappears without sliding there. In the popup it keeps its current slide.
- The dragged icon or line dims while dragging, as popup tiles do now.

### The popup's bar

The popup's tab tiles already drag to `#p-trash` (*Drop here to remove*).
Since the popup and panel share that bar, it becomes the same three-area bar
in the popup too: a dragged tile can go on Done or Delete. That keeps the
gesture the same in both places. Popup rows (groups) don't become draggable.

### Discovering it

- The panel's hover line, when the pointer isn't over anything, says
  *Hover for details · drag a tab or group to act on it* instead of today's
  *Hover a tab to see its details*.
- Every drag action is also in a menu: group actions in the group's ⋯ menu,
  tab actions in the tab's right-click menu. So dragging is never the only way
  to do something, and keyboard users lose nothing.

## Constraints

- Chrome MV3 extension, plain JS modules, no build step. `popup/panel.html` is
  generated from `popup/popup.html` by `scripts/sync-panel-html.mjs`; edit the
  popup page and re-sync.
- The panel runs `popup.js` with `?surface=panel`; panel rows are drawn by
  `popup/panel.js` through the `PanelContext` callbacks. New panel actions
  (archive, delete, pin, follow, the menu) come in as new context callbacks,
  not by importing popup internals.
- All writes go through `lib/storage.js` (write lock); colours and sizes from
  `config/tokens.css`, no ad-hoc values.
- Tests: browser flows in `test/flows.*.js` (run via `test/harness.html` with
  `mock-chrome.js`) and node tests `test/*.test.mjs`. Every new behaviour gets
  a flow test on each surface it touches.
- Add a user-facing line under `## [Unreleased]` in `docs/CHANGELOG.md`.

## Left to the builder

- The shared module's name and exact shape, and whether the ⋯ menu component
  is shared code or one per page using the shared list.
- How Delete's Undo restores storage order (index snapshot or similar).
- Exact copy of tooltips and toasts beyond what's written above.
- Drag image (default ghost is fine).
- The order of work (Part 1 first is the natural order, since Part 2's drops
  call Part 1's actions).
