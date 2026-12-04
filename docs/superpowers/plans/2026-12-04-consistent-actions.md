# Consistent Group Actions and Panel Drag-to-Act Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every group action (add this tab, pin, follow, archive/restore, open page, delete) is available on the popup, side panel and group page from one shared list, and the side panel lets you drag a tab or group onto a Done · Archive · Delete bar.

**Architecture:** A new `lib/group-actions.js` holds the action list and the archive/restore/delete behaviour (reminders, previews, undo snapshots). A new `lib/group-menu.js` renders a labelled menu from any item list, either into an existing container (group page) or as a floating popover (popup, panel). The popup's `#p-trash` bar becomes a three-zone `#p-drop` bar driven by one drag state in `popup.js`, which both popup tiles and panel icons/groups feed through `PanelContext`.

**Tech Stack:** Chrome MV3, plain ES modules, no build. Browser flow tests in `test/flows.*.js` via `test/harness.html` (served by `python test/serve.py`, launch config `tabbit-harness`); node tests `node --test test/*.test.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-04-consistent-actions-design.md`

## Global Constraints

- Action order everywhere: Add this tab · Pin/Unpin · Follow navigation/Stop following · Archive/Restore · Open group page · (divider) · Delete group.
- Add this tab is not on the group page; Open group page is not on the group page; Pin is hidden for archived groups.
- Group-page-only *Mark all done* sits after the shared items, before the divider.
- Toasts: `Archived "Name"` (Undo), `Restored "Name"`, `Deleted "Name"` (Undo, 6 s), `Tab removed` (Undo, existing), `Marked done` / `Marked not done` (Undo).
- Delete is a hard delete plus a snapshot; previews unpin only when the toast expires.
- Drop zones: Done (on-time green), Archive (amber accent), Delete (delayed red), from existing tokens. Inapplicable zones grey out and refuse the drop.
- Panel never animates; the popup bar keeps its slide.
- Panel idle hover hint: `Hover for details · drag a tab or group to act on it`.
- All storage via `lib/storage.js`; colours/sizes from `config/tokens.css`; JSDoc on every function; `popup/panel.html` regenerated with `node scripts/sync-panel-html.mjs` after editing `popup/popup.html`.
- Add a user-facing line under `## [Unreleased]` in `docs/CHANGELOG.md`.

## Review Focus

1. Undo after the popup has redrawn many times (stale group objects): undo must restore from the snapshot, not from a drawn copy. Test: archive, rerender, undo → stored group equals the original.
2. Dragging a tab icon must not open the tab, and a plain click must still open it. Test in Task 5.
3. A drag ended outside any zone (dragend without drop) leaves the bar hidden and data unchanged. Test in Task 5.
4. Deleting the group the group page shows, then Undo, brings it back on the board and in the sidebar. Test in Task 2.
5. A menu opened near the bottom of the narrow panel stays inside the viewport. Test in Task 3 (menu top + height ≤ innerHeight).

---

### Task 1: Shared action list and behaviour

**Files:**
- Create: `lib/group-actions.js`
- Modify: `lib/storage.js` (add `insertGroupAt`)
- Test: `test/group-actions.test.mjs`

**Interfaces:**
- Produces:
  - `groupMenuItems(group: TabGroup, surface: "popup"|"panel"|"page"): MenuItem[]` where `MenuItem = {id: string, label: string, icon: string /* svg */, danger?: boolean} | {divider: true}`. Ids: `add`, `pin`, `follow`, `archive`, `open`, `delete`.
  - `tabMenuItems(tab: SavedTab): MenuItem[]` → ids `open`, `done` (label *Mark done* / *Mark not done*), `remove` (*Remove from group*).
  - `ACTION_ICONS: Record<string,string>` (svg strings; reuse the popup's existing pin/archive/restore/follow/add/expand paths and the modal's delete path).
  - `setGroupArchived(groupId: string, archived: boolean): Promise<TabGroup|null>` — returns the group *as it was before* (for undo), or null if missing. Sets `archived`, `archivedAt`, clears `pinned` on archive; sends `CLEAR_REMINDERS` on archive, `SCHEDULE_REMINDERS` on restore when deadline is ahead and `reminderCount > 0`.
  - `revertArchive(before: TabGroup): Promise<void>` — writes back `archived`, `archivedAt`, `pinned` from `before` and reschedules/clears reminders to match.
  - `deleteGroupWithSnapshot(groupId: string): Promise<DeletedGroup|null>` where `DeletedGroup = {group: TabGroup, index: number, boardIndex: number /* -1 if not on board */, collapsed: boolean}`. Clears reminders, deletes, removes id from `boardGroupIds`/`boardCollapsedIds`.
  - `restoreDeletedGroup(snap: DeletedGroup): Promise<void>` — `insertGroupAt(snap.group, snap.index)`, puts board ids back, reschedules reminders if due.
  - `releaseDeletedGroup(snap: DeletedGroup): Promise<void>` — unpins the group's previews.
  - `storage.insertGroupAt(group: TabGroup, index: number): Promise<void>` — under the write lock; replaces an existing group with the same id instead of duplicating.

- [ ] **Step 1: Write failing node tests** in `test/group-actions.test.mjs` (mock `chrome.storage.local` and `chrome.runtime.sendMessage` like `concurrent-writes.test.mjs`, recording messages):
  - `groupMenuItems(active, "popup")` ids → `["add","pin","follow","archive","open",<divider>,"delete"]`
  - `groupMenuItems(active, "page")` ids → `["pin","follow","archive",<divider>,"delete"]`
  - `groupMenuItems(archived, "panel")` → no `pin`; archive label `"Restore"`
  - labels flip: pinned → `"Unpin"`, following → `"Stop following"`
  - `setGroupArchived("g1", true)` → stored archived true, pinned false; message `CLEAR_REMINDERS`; returned `before.pinned === true`
  - `revertArchive(before)` → stored equals original (archived false, pinned true)
  - `deleteGroupWithSnapshot("g2")` with g2 at index 1 and on the board at 0, collapsed → group gone, board ids pruned; `restoreDeletedGroup(snap)` → g2 back at index 1, `boardGroupIds[0] === "g2"`, collapsed again
  - `insertGroupAt` twice with same id → one copy
- [ ] **Step 2:** `node --test test/group-actions.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** Implement `lib/storage.js#insertGroupAt` and `lib/group-actions.js`. Previews via `lib/previews.js#unpinPreviews`; settings via `getSettings`/`updateSettings`.
- [ ] **Step 4:** `node --test test/*.test.mjs` → all pass.
- [ ] **Step 5:** Commit `Shared group actions: one list, archive and delete with undo`.

### Task 2: Group page menu

**Files:**
- Create: `lib/group-menu.js` (item rendering only in this task)
- Modify: `modal/modal.html` (`#m-menu` emptied to a container; add `#m-archived-flap` next to `#m-title`), `modal/modal.js`, `modal/modal.css`
- Test: `test/flows.modal.js`

**Interfaces:**
- Consumes: Task 1 `groupMenuItems`, `setGroupArchived`, `revertArchive`, `deleteGroupWithSnapshot`, `restoreDeletedGroup`, `releaseDeletedGroup`.
- Produces: `renderMenuItems(container: HTMLElement, items: MenuItem[], onPick: (id: string) => void): void` — fills `container` with `button.menu-item[role=menuitem][data-action=id]` (danger → `.menu-danger`) and `.menu-divider`.

- [ ] **Step 1: Failing flows** in `test/flows.modal.js`:
  - opening ⋯ lists `["Pin group"|"Pin", "Follow navigation", "Archive", "Mark all done", "Delete group"]` (exact: `["Pin","Follow navigation","Archive","Mark all done","Delete group"]`)
  - Archive → stored `archived: true`, page moves to another group, toast text `Archived "Reading list"`; Undo → archived false and page back on g-alpha
  - opening an archived group's page shows `#m-archived-flap` and the menu says `Restore`
  - Delete → one click deletes (no "Confirm delete"); toast `Deleted "…"`; Undo → group back in storage at its index and in the sidebar; with the group on the board first, it's back on the board
  - Follow in the menu flips `followNavigation` and the chip label
- [ ] **Step 2:** Run modal flows (navigate the preview to `/test/harness.html?surface=modal&run=1`, read `__results`) → new tests FAIL.
- [ ] **Step 3:** Implement: build `#m-menu` from `groupMenuItems(group,"page")` plus *Mark all done* on every render; remove `onDeleteClick`/arming; `removeGroup` uses `deleteGroupWithSnapshot` + toast with Undo (`restoreDeletedGroup` then `switchGroup(id)`) and `onExpire: releaseDeletedGroup`; archive follows the same switch-away path; `m-archived-flap` uses existing flap styling.
- [ ] **Step 4:** Modal flows → all pass (baseline 164 + new).
- [ ] **Step 5:** Commit `Group page: full action menu with Archive, one-click Delete with Undo`.

### Task 3: Popup menus

**Files:**
- Modify: `lib/group-menu.js` (add floating menu), `popup/popup.js`, `popup/popup.css`
- Test: `test/flows.popup.js`

**Interfaces:**
- Produces: `openFloatingMenu(anchor: HTMLElement|{x:number,y:number}, items: MenuItem[], onPick: (id: string) => void): void` and `closeFloatingMenu(): boolean`. One open at a time; `div.gm-menu[role=menu]` appended to `document.body`, positioned under the anchor (or at the point), flipped/clamped inside the viewport; Esc/outside click close; ↑↓ move, Enter picks; focus returns to the anchor on close.
- Produces (popup.js, used by Task 4/5): `runGroupAction(group: TabGroup, id: string): Promise<void>`, `runTabAction(group: TabGroup, tab: SavedTab, id: string): Promise<void>`; `archiveWithUndo(group)`, `deleteWithUndo(group)`, `setDoneWithUndo(group, tab, done)`.

- [ ] **Step 1: Failing flows** in `test/flows.popup.js`:
  - folded tray labels → `["Add this tab","Pin","Follow navigation","Archive","Open group page","More actions"]` (update the two existing tray assertions)
  - clicking *More actions* opens `.gm-menu` with `["Add this tab","Pin","Follow navigation","Archive","Open group page","Delete group"]`
  - Delete from menu → group gone, toast `Deleted "…"`, Undo → back at same index
  - Archive from tray → toast `Archived "…"` with Undo; Undo restores archived false
  - Esc closes the menu; a menu opened at the window bottom fits (`rect.bottom <= innerHeight`)
- [ ] **Step 2:** Popup flows → new tests FAIL.
- [ ] **Step 3:** Implement: `groupActionButtons` builds its icons from `groupMenuItems(group,"popup")` minus `delete`, plus a ⋯ button (`data-action="more"`, label *More actions*) opening `openFloatingMenu`; same in the unfolded bar (`row-icons`) and switcher; `setArchived` replaced by `archiveWithUndo`; menu styles `.gm-menu` in `popup.css` matching the modal's `.popover-menu`.
- [ ] **Step 4:** Popup flows → all pass.
- [ ] **Step 5:** Commit `Popup: shared action labels and a More actions menu with Delete`.

### Task 4: Side panel menus and archived section

**Files:**
- Modify: `popup/panel.js`, `popup/panel.css`, `popup/popup.js` (`panelContext`, `renderMain`, `renderArchived`)
- Test: `test/flows.panel.js`

**Interfaces:**
- Consumes: Task 3 `openFloatingMenu`, `runGroupAction`, `runTabAction`.
- Produces: `PanelContext` gains `groupAction(group, id): Promise<void>`, `tabAction(group, tab, id): Promise<void>`; `renderPanel(all, ctx, archived = [])`.

- [ ] **Step 1: Failing flows** in `test/flows.panel.js`:
  - each icon row and tree line has a `.pn-menu-btn` labelled `More actions for <name>`
  - clicking it opens `.gm-menu` with `["Add this tab","Pin","Follow navigation","Archive","Open group page","Delete group"]`
  - `contextmenu` on a group name opens the same menu; on a tab icon opens `["Open","Mark done","Remove from group"]`; *Mark done* sets `done: true`
  - archiving from the menu moves the group under `Archived · 1`; expanding it shows the group drawn as a panel row (`.pn-group.is-archived` / `.pt-group.is-archived`), whose menu says `Restore`
  - `#archived-section` stays hidden in the panel
  - the idle hint reads `Hover for details · drag a tab or group to act on it` (update the two existing assertions)
- [ ] **Step 2:** Panel flows → new tests FAIL (the known flaky "still stops at two rows" may also fail; ignore it).
- [ ] **Step 3:** Implement: `renderArchived` hides the section when `SURFACE === "panel"` and `renderMain` passes `archived` to `renderPanel`; panel draws a fold `Archived · N` (state in `localStorage["tabbit-panel-archived"]`) before the footer, skipped while searching; ⋯ button on `.pn-line` and `.pt-group`; `contextmenu` listeners on group name/toggle and tab icon/tree tab with `preventDefault()`.
- [ ] **Step 4:** Panel flows → all pass (except the known flaky one if it flakes).
- [ ] **Step 5:** Commit `Side panel: action menus, tab menu, archived groups in panel style`.

### Task 5: The drop bar

**Files:**
- Modify: `popup/popup.html` (replace `#p-trash` with `#p-drop` holding three `.drop-zone[data-zone=done|archive|delete]`), regenerate `popup/panel.html`, `popup/popup.js`, `popup/popup.css`, `popup/panel.css`, `popup/panel.js`
- Test: `test/flows.popup.js`, `test/flows.panel.js`

**Interfaces:**
- Consumes: Task 3 `runGroupAction`, `runTabAction`.
- Produces: `PanelContext` gains `startDrag(item: DragItem): void`, `endDrag(): void` where `DragItem = {kind: "tab", groupId: string, tabId: string} | {kind: "group", groupId: string}`.

Zone rules (from the spec table): tab → Done (label *Not done* if the tab is done), Archive greyed, Delete removes; group → Done greyed, Archive (label *Restore* if archived), Delete deletes. Greyed zone: `aria-disabled="true"`, no `is-drop-target`, `dropEffect = "none"`.

- [ ] **Step 1: Failing flows:**
  - popup: bar hidden at rest; dragging a tile shows `#p-drop` with Archive disabled; drop on Done → tab done, toast `Marked done`; drop on Delete → removed, toast `Tab removed` (rewrite the existing `p-trash` assertions to target `[data-zone=delete]`)
  - panel: `.pn-icon` and `.pn-name` are `draggable`; dragstart on an icon shows the bar with Archive disabled; dragstart on a group name shows Done disabled; drop group on Archive → archived with toast; drop archived group on Archive (labelled `Restore`) → restored; drop group on Delete → deleted, Undo → back
  - panel: dragend without a drop → bar hidden, storage unchanged
  - panel: after a drag, a click on the icon still opens the tab (opened-tab call logged), and `dragstart` does not log one
  - panel: bar has no transition/animation (`getComputedStyle(bar).animationName === "none"`)
- [ ] **Step 2:** Popup + panel flows → new tests FAIL.
- [ ] **Step 3:** Implement: one `dragItem` in `popup.js`, `showDropBar(item)` sets zone labels/disabled state, zone `dragover`/`dragleave`/`drop` handlers call `runTabAction`/`runGroupAction` (`done`, `remove`, `archive`, `delete`); `wireTileDrag` uses it; panel sets `draggable = true` and calls `ctx.startDrag`/`ctx.endDrag` on icons, dropdown icons, tree tabs, `.pn-name`, `.pt-toggle`; dims with `.is-dragging`; `panel.css` turns off the bar animation; run `node scripts/sync-panel-html.mjs`.
- [ ] **Step 4:** All flows (popup, panel, modal) and `node --test test/*.test.mjs` → pass.
- [ ] **Step 5:** Commit `Drag a tab or group onto Done, Archive or Delete`.

### Task 6: Changelog and final check

**Files:**
- Modify: `docs/CHANGELOG.md`, `README.md` (feature list line if it lists actions)

- [ ] **Step 1:** Add under `## [Unreleased]`: an *Added* entry for drag-to-act in the side panel and the ⋯ menus, a *Changed* entry for one-click Delete with Undo on the group page and Archive on every surface.
- [ ] **Step 2:** Screenshot the panel mid-drag and the group page menu in the preview to confirm the look.
- [ ] **Step 3:** Commit `Changelog: consistent actions and drag-to-act`.
