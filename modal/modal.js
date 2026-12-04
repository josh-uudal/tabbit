/**
 * @file The group-detail page. Opened in its own browser tab by the popup,
 * reads ?groupId=... from the URL, and persists every change directly through
 * chrome.storage.local + IndexedDB.
 *
 * Layout: the tab list is the page. The header carries identity (click-to-rename,
 * colour popover), status (progress + time left), and the one primary action;
 * group settings live behind a summary line that expands; the selected tab's
 * detail slides in as a drawer. Everything that isn't the tab list is either
 * one line tall or not on screen.
 *
 * @module modal/modal
 */

import { GROUP_COLORS, GROUP_COLOR_HEX, ACCENT, MODES, REPEATS, DEFAULT_SETTINGS, MODAL_TAB_STYLES, BOARD_ROW_STYLES, BOARD_NARROW_PX } from "../config/constants.js";
import {
  getGroup, getGroups, upsertGroup, updateGroup, getSettings, updateSettings, nextUndoneTab,
} from "../lib/storage.js";
import { createSavedTab, createTabGroup } from "../lib/models.js";
import {
  getPreview, previewKeyForUrl,
  pinPreviews, unpinPreviews, formatBytes,
} from "../lib/previews.js";
import { openTrackedTabs } from "../lib/tracking.js";
import {
  groupMenuItems, ACTION_ICONS, setGroupArchived, revertArchive,
  deleteGroupWithSnapshot, restoreDeletedGroup, releaseDeletedGroup,
} from "../lib/group-actions.js";
import { renderMenuItems, menuKeydown } from "../lib/group-menu.js";
import { computeReminderTimes } from "../lib/reminders.js";
import { formatDate, relativeTime, hostOf, escapeHtml, safeHref } from "../lib/format.js";
import { paintDeparture, paintVisit, refreshDepartures, compareDepartures, departureTime } from "../lib/departures.js";
import { resumeTab, pickRandom, leftOffAt, collectionStatus, rediscoverPicks, rediscoverLine } from "../lib/collections.js";

const params = new URLSearchParams(location.search);
/** The open group. Mutable: the sidebar switches groups in place. */
let GROUP_ID = params.get("groupId");

/** Transient edit-form state. */
const edit = { color: GROUP_COLORS[0].key, mode: MODES.consistency.key, tags: [] };

/** Id of the tab whose detail drawer is open, or null when it's closed. */
let selectedTabId = null;
/** Active sort mode for the middle-column tab list. */
let sortMode = "manual";
/** Current text filter for the middle-column tab list (lowercased). */
let tabQuery = "";
/** Id of the tab currently being dragged in the middle column, if any. */
let dragTabId = null;
/** After a keyboard reorder, the grip of this tab regains focus post-render. */
let focusGripTabId = null;
/** The most recently rendered group, repainted each second by the time ticker. */
let tickGroup = null;
/** User settings, loaded once on open (compact layout, etc.). */
let settings = { ...DEFAULT_SETTINGS };
/** Whether the sidebar's archived block is expanded. Cosmetic, so localStorage. */
let sidebarArchivedOpen = localStorage.getItem("tabbit-side-archived") === "1";
/** Clocks painted before this moment (performance.now) flip in; see intro(). */
let introUntil = 0;
/** Where a tab's "left off at" came from, for its tooltip. */
const LEFT_OFF_SOURCE = {
  title: "from the page title",
  scroll: "from how far you scrolled",
  note: "from your note",
};
/**
 * The tabs on the Rediscover shelf, drawn when a group opens and on Shuffle —
 * not on every render, or the shelf would reshuffle under your cursor.
 */
let rediscover = { groupId: null, ids: [] };
/** Which head actions the open group offers; the board hides both. */
let headActions = { cont: true, random: false };
/** Whether the detail panel is pinned open as a column instead of overlaying. */
let drawerPinned = localStorage.getItem("tabbit-drawer-pinned") === "1";

/**
 * Entry point: render once, then wire static controls.
 * @returns {Promise<void>}
 */
async function init() {
  if (!GROUP_ID) {
    document.body.textContent = "Missing group id.";
    return;
  }
  // A neutral placeholder until the first render decides between board and
  // group — the page may well open straight onto the board.
  document.title = "Tabbit";
  // Long enough to cover the first render's async rail and board, short
  // enough that nothing painted by a later click flips.
  introUntil = performance.now() + 1500;
  settings = await getSettings();
  toggleSidebar(localStorage.getItem("tabbit-sidebar") !== "0");
  setDrawerPinned(drawerPinned);
  wireStaticControls();
  await render({ seedEdits: true });
  // Re-tick every countdown on the page — header, rail, board — once a second.
  setInterval(() => refreshDepartures(), 1000);
}

/**
 * Paint options for a clock: spin it into place while the page is still on
 * its first load, paint it plainly ever after. Re-renders and the ticker
 * should swap numbers quietly; only opening the page earns the flip.
 * @returns {{flip: boolean}} Options for paintDeparture.
 */
function intro() {
  return { flip: performance.now() < introUntil };
}

/** Past this many tabs, segments get too thin to read; the bar goes continuous. */
const MAX_SEGMENTS = 24;

/**
 * Progress as a row of segments, one per tab, filled for each done tab — a
 * departure board's carriages rather than a percentage. Past MAX_SEGMENTS
 * (or with no tabs) it is one continuous bar.
 * @param {{tabs: {done: boolean}[]}} group The group (only its tabs are read).
 * @returns {HTMLElement} The bar.
 */
function progressSegments(group) {
  const total = group.tabs.length;
  const done = group.tabs.filter((t) => t.done).length;
  const bar = document.createElement("div");
  bar.className = "segs";
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", `${done} of ${total} done`);
  if (total === 0 || total > MAX_SEGMENTS) {
    bar.classList.add("is-continuous");
    const fill = document.createElement("span");
    fill.className = "seg-fill";
    fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
    bar.appendChild(fill);
    return bar;
  }
  for (let i = 0; i < total; i++) {
    const seg = document.createElement("span");
    seg.className = "seg" + (i < done ? " is-done" : "");
    bar.appendChild(seg);
  }
  return bar;
}
// The harness checks the helper's edges directly.
window.__tabbitProgressSegments = progressSegments;

/**
 * Wire close, save, open-all, and delete controls.
 * @returns {void}
 */
function wireStaticControls() {
  document.getElementById("close-btn").addEventListener("click", () => window.close());
  document.getElementById("m-save-edits").addEventListener("click", saveEdits);
  document.getElementById("m-open-all").addEventListener("click", openAll);
  document.getElementById("m-continue").addEventListener("click", continueReading);
  document.getElementById("m-random").addEventListener("click", openRandom);
  document.getElementById("m-sort").addEventListener("change", (e) => {
    sortMode = e.target.value;
    render();
  });
  document.getElementById("m-add-toggle").addEventListener("click", () => openAddLinks(GROUP_ID));
  document.getElementById("m-drawer-prev").addEventListener("click", () => stepSelection(-1));
  document.getElementById("m-drawer-next").addEventListener("click", () => stepSelection(1));
  wireAddLinks();
  document.getElementById("m-count-dec").addEventListener("click", () => stepCount(-1));
  document.getElementById("m-count-inc").addEventListener("click", () => stepCount(1));
  // One button, two densities: whichever layout is showing is the one it means.
  document.getElementById("m-style-toggle")
    .addEventListener("click", () => (isBoard() ? cycleBoardRowStyle() : cycleTabStyle()));
  document.getElementById("m-board-fold").addEventListener("click", toggleFoldAll);

  wireRename();
  wirePopovers();
  wirePalette();
  document.getElementById("m-summary").addEventListener("click", toggleSettings);
  // Both follow controls save on the spot; the panel's Save button leaves it be.
  document.getElementById("m-follow-chip").addEventListener("click", (e) =>
    setFollow(e.currentTarget.getAttribute("aria-pressed") !== "true"));
  document.getElementById("m-follow").addEventListener("change", (e) => setFollow(e.target.checked));
  // Closing the page accepts whatever a toast's Undo was holding back (a
  // deleted group's previews are let go then), as the popup does.
  window.addEventListener("pagehide", flushToastExpire);
  document.getElementById("m-drawer-close").addEventListener("click", closeDrawer);
  document.getElementById("m-drawer-pin").addEventListener("click", () => setDrawerPinned());
  // Re-evaluate on resize: the pin fits or it doesn't, and that can change.
  window.addEventListener("resize", applyDrawerMode);
  document.getElementById("m-scrim").addEventListener("click", closeDrawer);
  document.getElementById("m-side-toggle").addEventListener("click", () => toggleSidebar());
  document.getElementById("m-side-search").addEventListener("click", openPalette);

  document.getElementById("m-side-board").addEventListener("click", () => setDetailView("board"));
  document.getElementById("m-board-toggle")
    .addEventListener("click", () => setDetailView(isBoard() ? "list" : "board"));
  document.getElementById("m-board-add").addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = document.getElementById("m-board-add-pop");
    if (pop.hidden) openBoardAdd();
    else { pop.hidden = true; document.getElementById("m-board-add").setAttribute("aria-expanded", "false"); }
  });
  document.getElementById("m-board-add-pop").addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => {
    const pop = document.getElementById("m-board-add-pop");
    if (!pop.hidden) {
      pop.hidden = true;
      document.getElementById("m-board-add").setAttribute("aria-expanded", "false");
    }
  });

  // Dropping on empty board space appends, which is the only way to seed a
  // board that has no panels to aim at yet.
  const board = document.getElementById("m-board");
  board.addEventListener("dragover", (e) => {
    if (!dragSidebarGroupId || settings.boardGroupIds.includes(dragSidebarGroupId)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    board.classList.add("is-drop-target");
  });
  board.addEventListener("dragleave", () => board.classList.remove("is-drop-target"));
  board.addEventListener("drop", (e) => {
    e.preventDefault();
    board.classList.remove("is-drop-target");
    if (dragSidebarGroupId) addToBoard(dragSidebarGroupId);
  });

  // The spine peek is positioned against a spine, which scrolling and resizing
  // both move out from under it.
  board.addEventListener("scroll", hidePeek, { passive: true });
  window.addEventListener("resize", hidePeek);
  // Crossing the narrow breakpoint changes what "folded" means, so the board is
  // rebuilt rather than restyled — a spine has no body to hide.
  narrowBoard.addEventListener("change", () => { if (isBoard()) renderBoard(); });

  // …and the same gesture in reverse: drag a column back to the rail to take it
  // off the board. The group itself is untouched — it goes back to being one of
  // the many, which is exactly what the rail is.
  const sidebar = document.getElementById("m-sidebar");
  sidebar.addEventListener("dragover", (e) => {
    if (!dragPanelId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    sidebar.classList.add("is-drop-target");
  });
  sidebar.addEventListener("dragleave", (e) => {
    // Only when the pointer actually left the rail, not on the way between the
    // rows inside it.
    if (!sidebar.contains(e.relatedTarget)) sidebar.classList.remove("is-drop-target");
  });
  sidebar.addEventListener("drop", (e) => {
    e.preventDefault();
    sidebar.classList.remove("is-drop-target");
    if (dragPanelId) removeFromBoard(dragPanelId);
  });

  // A board row is only draggable while its grip is held; letting go anywhere
  // hands the row back to click-to-open.
  document.addEventListener("mouseup", () => {
    document.querySelectorAll(".board-row[draggable='true']")
      .forEach((r) => { r.draggable = false; });
  });
  document.getElementById("m-new-group").addEventListener("click", createEmptyGroup);
  document.getElementById("m-save-window").addEventListener("click", saveThisWindow);

  // Show the shortcut the way this platform writes it.
  if (/mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? "")) {
    document.getElementById("m-side-search-kbd").textContent = "⌘K";
  }

  wireTrashZone();

  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+K opens the palette from anywhere, including out of a text field.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (document.getElementById("m-palette").hidden) openPalette();
      else closePalette();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (removeSelectedTabByKey(e)) e.preventDefault();
      return;
    }
    // Step through tabs while one is open in the panel, unless the keys are
    // busy elsewhere: typing, a dialog, or the board (which has its own).
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    if (step && selectedTabId && !isBoard() && !e.ctrlKey && !e.metaKey && !e.altKey
        && !e.target.closest?.("textarea, select, [contenteditable], input:not([type=checkbox])")
        && document.getElementById("m-palette").hidden && !isAddLinksOpen()) {
      e.preventDefault();
      stepSelection(step);
      return;
    }
    if (e.key !== "Escape") return;
    // Escape backs out of whatever is open, innermost first. The toast counts
    // as innermost: it's the newest thing on screen and sits over the header.
    if (dismissToast()) { /* handled */ }
    else if (isAddLinksOpen()) closeAddLinks();
    else if (!document.getElementById("m-palette").hidden) closePalette();
    // Pinned, Escape clears the selection but leaves the panel — it's furniture
    // at that point, not something you dismissed into existence.
    else if (selectedTabId || !document.getElementById("m-drawer").hidden) closeDrawer();
    else if (closeAnyPopover()) { /* handled */ }
    else if (document.getElementById("m-summary").getAttribute("aria-expanded") === "true") {
      toggleSettings();
    }
  });

  const search = document.getElementById("m-search");
  search.addEventListener("input", () => {
    tabQuery = search.value.trim().toLowerCase();
    document.getElementById("m-search-clear").hidden = !search.value;
    render();
  });
  document.getElementById("m-search-clear").addEventListener("click", () => {
    search.value = "";
    tabQuery = "";
    document.getElementById("m-search-clear").hidden = true;
    render();
    search.focus();
  });

  applyStyleButtons();
}

/** Tooltip for each tab-list density. */
const STYLE_LABELS = {
  timetable: "Tab list: timetable — click for thumbnails",
  thumb: "Tab list: thumbnails — click for compact",
  compact: "Tab list: compact — click for minimal",
  minimal: "Tab list: minimal — click for timetable",
};

/** Tooltip for each board row density. */
const BOARD_ROW_LABELS = {
  comfortable: "Board rows: comfortable — click for compact",
  compact: "Board rows: compact — click for minimal",
  minimal: "Board rows: minimal — click for comfortable",
};

/**
 * Reflect the current density on its button. The same button serves both
 * layouts, because it means the same thing in each — "how much room does one
 * tab get" — and only one layout is ever on screen to answer for.
 * @returns {void}
 */
function applyStyleButtons() {
  const styleBtn = document.getElementById("m-style-toggle");
  const board = isBoard();
  const style = board ? settings.boardRowStyle : settings.modalTabStyle;
  const labels = board ? BOARD_ROW_LABELS : STYLE_LABELS;
  const roomiest = board ? "comfortable" : "thumb";
  styleBtn.classList.toggle("is-active", style !== roomiest);
  styleBtn.dataset.style = style;
  styleBtn.title = labels[style] ?? labels[roomiest];
}

/**
 * Advance the tab-list density (timetable → thumb → compact → minimal),
 * persist, repaint.
 * How many columns the cards flow into is not a setting — the grid auto-fills
 * from the window width.
 * @returns {Promise<void>}
 */
async function cycleTabStyle() {
  const i = MODAL_TAB_STYLES.indexOf(settings.modalTabStyle);
  const next = MODAL_TAB_STYLES[(i + 1) % MODAL_TAB_STYLES.length];
  settings = await updateSettings({ modalTabStyle: next });
  applyStyleButtons();
  await render();
}

/**
 * Advance the board row density (comfortable → compact → minimal) and persist.
 * Only the board repaints: the list view has its own density and is not on
 * screen to care.
 * @returns {Promise<void>}
 */
async function cycleBoardRowStyle() {
  const i = BOARD_ROW_STYLES.indexOf(settings.boardRowStyle);
  const next = BOARD_ROW_STYLES[(i + 1) % BOARD_ROW_STYLES.length];
  settings = await updateSettings({ boardRowStyle: next });
  applyStyleButtons();
  await renderBoard();
}

// ============================================================
// Add tabs — paste a link, or pick from what's already open
// ============================================================

/** Group the add-tabs dialog is filling, or null while it is closed. */
let addLinksGroupId = null;
/** Browser tab ids ticked in the dialog. */
const addLinksPicked = new Set();
/** The open browser tabs the dialog is listing, read when it opened. */
let addLinksTabs = [];

/**
 * Open the add-tabs dialog for a group. Reads the browser's open tabs once, on
 * open: the list is a snapshot you are choosing from, and having rows appear or
 * vanish under the cursor while you tick them would be worse than slightly
 * stale.
 * @param {string} groupId The group to add to.
 * @returns {Promise<void>}
 */
async function openAddLinks(groupId) {
  const group = await getGroup(groupId);
  if (!group) return;
  addLinksGroupId = groupId;
  addLinksPicked.clear();

  const open = await chrome.tabs.query({});
  // Only real web pages: chrome:// and extension pages (this one included)
  // cannot be reopened from a saved link, so offering them would be a lie.
  addLinksTabs = open.filter((t) => /^https?:/.test(t.url ?? ""));

  document.getElementById("m-addlinks-title").textContent = `Add to ${group.name}`;
  document.getElementById("m-addlinks-url").value = "";
  document.getElementById("m-addlinks").hidden = false;
  await renderAddLinksList();
  document.getElementById("m-addlinks-url").focus();
}

/**
 * Close the dialog and drop its transient state.
 * @returns {void}
 */
function closeAddLinks() {
  document.getElementById("m-addlinks").hidden = true;
  addLinksGroupId = null;
  addLinksPicked.clear();
  addLinksTabs = [];
}

/** Whether the add-tabs dialog is showing. */
function isAddLinksOpen() {
  return !document.getElementById("m-addlinks").hidden;
}

/**
 * Paint the list of open tabs, marking the ones this group already holds so the
 * same page can't be added twice by accident.
 * @returns {Promise<void>}
 */
async function renderAddLinksList() {
  const host = document.getElementById("m-addlinks-list");
  const group = await getGroup(addLinksGroupId);
  if (!group) return;
  const already = new Set(group.tabs.map((t) => normalizeUrl(t.url)));

  host.innerHTML = "";
  if (addLinksTabs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "addlinks-empty";
    empty.textContent = "No open web pages to add. Paste a link above instead.";
    host.appendChild(empty);
    syncAddLinksFoot(0);
    return;
  }

  let addable = 0;
  for (const t of addLinksTabs) {
    const saved = already.has(normalizeUrl(t.url));
    if (!saved) addable += 1;

    const row = document.createElement("label");
    row.className = "addlinks-row" + (saved ? " is-saved" : "");

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "check";
    check.disabled = saved;
    check.checked = addLinksPicked.has(t.id);
    check.addEventListener("change", () => {
      if (check.checked) addLinksPicked.add(t.id);
      else addLinksPicked.delete(t.id);
      syncAddLinksFoot(addable);
    });

    const fav = tabCardFavicon(t.favIconUrl ? { favIconUrl: t.favIconUrl } : {});

    const text = document.createElement("span");
    text.className = "addlinks-text";
    const title = document.createElement("span");
    title.className = "addlinks-row-title";
    title.textContent = t.title || hostOf(t.url);
    const sub = document.createElement("span");
    sub.className = "addlinks-row-sub";
    sub.textContent = saved ? `${hostOf(t.url)} · already in this group` : hostOf(t.url);
    text.append(title, sub);

    row.append(check, fav, text);
    row.title = `${t.title}\n${t.url}`;
    host.appendChild(row);
  }
  syncAddLinksFoot(addable);
}

/**
 * Reflect the current selection on the dialog's footer and Select-all control.
 * @param {number} addable How many listed tabs aren't already in the group.
 * @returns {void}
 */
function syncAddLinksFoot(addable) {
  const n = addLinksPicked.size;
  document.getElementById("m-addlinks-count").textContent =
    n ? `${n} selected` : "";
  document.getElementById("m-addlinks-add").disabled = n === 0;
  document.getElementById("m-addlinks-add").textContent =
    n ? `Add ${n} tab${n === 1 ? "" : "s"}` : "Add selected";
  const all = document.getElementById("m-addlinks-all");
  all.hidden = addable === 0;
  all.textContent = n >= addable ? "Clear selection" : "Select all";
}

/**
 * Tick or untick every addable row at once.
 * @returns {Promise<void>}
 */
async function toggleAddLinksAll() {
  const group = await getGroup(addLinksGroupId);
  if (!group) return;
  const already = new Set(group.tabs.map((t) => normalizeUrl(t.url)));
  const addable = addLinksTabs.filter((t) => !already.has(normalizeUrl(t.url)));
  if (addLinksPicked.size >= addable.length) addLinksPicked.clear();
  else addable.forEach((t) => addLinksPicked.add(t.id));
  await renderAddLinksList();
}

/**
 * Add the pasted link to the target group. The dialog stays open so several
 * links can go in one after another, and the list repaints so the new one shows
 * as already added if it was also open in the browser.
 * @returns {Promise<void>}
 */
async function addPastedLink() {
  const input = document.getElementById("m-addlinks-url");
  const raw = input.value.trim();
  if (!raw) return;
  let parsed;
  try { parsed = new URL(raw); } catch {
    input.classList.add("is-invalid");
    return;
  }
  input.classList.remove("is-invalid");

  const group = await getGroup(addLinksGroupId);
  if (!group) return;
  // Seed with the hostname so the row reads sensibly at once; the real page
  // title fills in when the fetch lands.
  const tab = createSavedTab({ url: parsed.href, title: parsed.hostname, favIconUrl: "" });
  tab.previewKey = previewKeyForUrl(parsed.href);
  group.tabs.push(tab);
  await upsertGroup(group);
  input.value = "";
  await renderAddLinksList();
  await render();
  showToast(`Added ${parsed.hostname}`);
  input.focus();

  const title = await fetchPageTitle(parsed.href);
  if (!title) return;
  const fresh = await getGroup(group.id);
  const saved = fresh?.tabs.find((t) => t.id === tab.id);
  if (!saved) return;
  saved.title = title;
  await upsertGroup(fresh);
  await render();
}

/**
 * Add every ticked open tab to the group. The browser tabs are left open —
 * this is "also keep this", not "put this away"; closing them is what Save this
 * window is for.
 * @returns {Promise<void>}
 */
async function addPickedTabs() {
  const group = await getGroup(addLinksGroupId);
  if (!group) return;
  const already = new Set(group.tabs.map((t) => normalizeUrl(t.url)));
  const picked = addLinksTabs.filter(
    (t) => addLinksPicked.has(t.id) && !already.has(normalizeUrl(t.url))
  );
  if (picked.length === 0) { closeAddLinks(); return; }

  const saved = picked.map((t) => {
    const st = createSavedTab(t);
    st.previewKey = previewKeyForUrl(t.url);
    return st;
  });
  group.tabs.push(...saved);
  await pinPreviews(saved.map((t) => t.previewKey));
  await upsertGroup(group);

  closeAddLinks();
  await render();
  showToast(`Added ${saved.length} tab${saved.length === 1 ? "" : "s"} to ${group.name}`);
}

/**
 * Wire the dialog's static controls.
 * @returns {void}
 */
function wireAddLinks() {
  document.getElementById("m-addlinks-close").addEventListener("click", closeAddLinks);
  document.getElementById("m-addlinks-cancel").addEventListener("click", closeAddLinks);
  document.getElementById("m-addlinks-add").addEventListener("click", addPickedTabs);
  document.getElementById("m-addlinks-all").addEventListener("click", toggleAddLinksAll);
  document.getElementById("m-addlinks-paste-btn").addEventListener("click", addPastedLink);

  const url = document.getElementById("m-addlinks-url");
  url.addEventListener("keydown", (e) => { if (e.key === "Enter") addPastedLink(); });
  url.addEventListener("input", () => url.classList.remove("is-invalid"));

  // Clicking the backdrop dismisses; clicking the box must not.
  document.getElementById("m-addlinks").addEventListener("click", (e) => {
    if (e.target.id === "m-addlinks") closeAddLinks();
  });
}

// ============================================================
// Board — several groups side by side
// ============================================================

/** Id of the group panel being dragged within the board, if any. */
let dragPanelId = null;
/** Id of the group being dragged in from the sidebar, if any. */
let dragSidebarGroupId = null;
/** The tab being dragged from a board column: `{groupId, tabId}` or null. */
let dragBoardTab = null;
/** After a keyboard reorder on the board, this row's grip regains focus. */
let focusBoardGrip = null;
/** Matches while the window is too narrow to stand columns side by side. */
const narrowBoard = window.matchMedia(`(max-width: ${BOARD_NARROW_PX}px)`);
/**
 * On a narrow window, the single column left open. Null folds everything. This
 * is a fact about the window, not about the arrangement, so it stays out of
 * `boardCollapsedIds` — widening the window must give back the board you had.
 */
let narrowOpenId = localStorage.getItem("tabbit-board-open") || null;
/**
 * Whether the narrow board has ever been told which column to keep open. It
 * separates "nothing chosen yet", which should open something, from "the user
 * folded every column", which should stay folded.
 */
let narrowChosen = localStorage.getItem("tabbit-board-open") !== null;
/** Whether the board layout is showing. */
function isBoard() {
  return settings.detailView === "board";
}

/**
 * Show the head actions the open group offers (see render), none on the board.
 * @returns {void}
 */
function applyHeadActions() {
  const board = isBoard();
  document.getElementById("m-continue").hidden = board || !headActions.cont;
  document.getElementById("m-random").hidden = board || !headActions.random;
}

/**
 * Cut text to a length, ending in "…" when it was cut.
 * @param {string} text The text.
 * @param {number} max The longest it may be.
 * @returns {string}
 */
function clip(text, max) {
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + "…";
}

/**
 * Whether a group's board column is folded to a spine right now — either
 * because it was folded, or because the window is only wide enough for one.
 * @param {string} groupId The group id.
 * @returns {boolean}
 */
function isColumnCollapsed(groupId) {
  if (narrowBoard.matches) return groupId !== narrowOpenId;
  return settings.boardCollapsedIds.includes(groupId);
}

/**
 * Choose the column a narrow window keeps open, remembering it across opens.
 * Cosmetic and window-shaped, so localStorage rather than settings.
 * @param {string|null} groupId The column to open, or null to fold them all.
 * @returns {void}
 */
function setNarrowOpen(groupId) {
  narrowOpenId = groupId ?? null;
  narrowChosen = true;
  // Stored empty rather than removed: "" is a choice — every column folded —
  // and a missing key is the absence of one.
  localStorage.setItem("tabbit-board-open", groupId ?? "");
}

/**
 * Switch between the single-group list and the multi-group board.
 * @param {"list"|"board"} view The layout to show.
 * @returns {Promise<void>}
 */
async function setDetailView(view) {
  if (view === settings.detailView) return;
  settings = await updateSettings({ detailView: view });
  closeDrawer();
  await render({ seedEdits: true });
}

/**
 * Show or hide the parts of the page that only make sense for one group. The
 * board isn't about a single group, so its identity, status bars and per-group
 * actions step aside rather than claiming to describe what you're looking at.
 * @param {import("../lib/models.js").TabGroup} group The current group.
 * @returns {void}
 */
function applyDetailView(group) {
  const board = isBoard();
  // The board is the one layout that owns the whole viewport: its columns are
  // full height and it scrolls sideways, so the page stops scrolling vertically.
  document.body.classList.toggle("is-board", board);
  document.getElementById("m-board").hidden = !board;
  document.getElementById("m-tabs").hidden = board;
  if (board) document.getElementById("m-rediscover").hidden = true;
  document.getElementById("m-dupes").hidden = board || document.getElementById("m-dupes").hidden;
  document.querySelector(".head-status").hidden = board;
  document.querySelector(".tabs-search").hidden = board;
  document.getElementById("m-sort").hidden = board;
  document.getElementById("m-add-toggle").hidden = board;
  // The density button stays: it means "how much room does one tab get", which
  // the board answers with its own scale rather than not at all.
  document.getElementById("m-style-toggle").hidden = false;
  document.getElementById("m-tabs-count").hidden = board;
  document.getElementById("m-board-add-wrap").hidden = !board;
  document.getElementById("m-board-fold").hidden = !board;
  applyHeadActions();
  document.getElementById("m-open-all").hidden = board;
  document.getElementById("m-more").hidden = board;
  document.getElementById("m-color").hidden = board;
  // Everything below describes one group, and the board is not about one group.
  // Left showing, each would be describing whichever group you last had open.
  if (board) {
    document.getElementById("m-settings").hidden = true;
    document.getElementById("m-summary").setAttribute("aria-expanded", "false");
  } else {
    hidePeek();
  }
  applyStyleButtons();
  applyDrawerMode();

  const boardToggle = document.getElementById("m-board-toggle");
  boardToggle.classList.toggle("is-active", board);
  boardToggle.setAttribute("aria-pressed", String(board));
  boardToggle.title = board ? "Back to the group" : "Show the board";

  const boardBtn = document.getElementById("m-side-board");
  boardBtn.classList.toggle("is-active", board);
  boardBtn.setAttribute("aria-current", String(board));
  document.getElementById("m-side-board-count").textContent =
    settings.boardGroupIds.length ? String(settings.boardGroupIds.length) : "";

  const title = document.getElementById("m-title");
  if (board) {
    title.textContent = "Board";
    title.style.cursor = "default";
    document.getElementById("m-tabs-badge").textContent =
      `${settings.boardGroupIds.length} group${settings.boardGroupIds.length === 1 ? "" : "s"}`;
  } else if (group) {
    title.style.cursor = "text";
    title.textContent = group.name;
  }
  // The browser tab's own title follows the same rule: on the board it would
  // otherwise keep naming whichever group the popup happened to open.
  document.title = board ? "Board · Tabbit" : group ? `${group.name} · Tabbit` : "Tabbit";
}

/**
 * Paint the board from the saved order, dropping ids whose group is gone.
 * @returns {Promise<void>}
 */
async function renderBoard() {
  const host = document.getElementById("m-board");
  // The peek points at a spine that is about to be replaced.
  hidePeek();
  host.classList.toggle("is-rows-compact", settings.boardRowStyle === "compact");
  host.classList.toggle("is-rows-minimal", settings.boardRowStyle === "minimal");

  // A repaint must not throw away where each column was scrolled to — ticking a
  // tab off halfway down a long column would otherwise snap it back to the top.
  const scrolled = new Map();
  host.querySelectorAll(".board-panel").forEach((p) => {
    const body = p.querySelector(".board-panel-body");
    if (body) scrolled.set(p.dataset.groupId, body.scrollTop);
  });
  const scrolledAcross = host.scrollLeft;

  host.innerHTML = "";
  const groups = await getGroups();
  const byId = new Map(groups.map((g) => [g.id, g]));

  const live = settings.boardGroupIds.filter((id) => byId.has(id));
  const folded = settings.boardCollapsedIds.filter((id) => live.includes(id));
  if (live.length !== settings.boardGroupIds.length ||
      folded.length !== settings.boardCollapsedIds.length) {
    settings = await updateSettings({ boardGroupIds: live, boardCollapsedIds: folded });
  }
  // Fold-all reads the board rather than tracking it, so it is synced here —
  // from the same pruned list the columns themselves are built from.
  syncFoldAll();

  if (live.length === 0) {
    const empty = document.createElement("div");
    empty.className = "board-empty";
    empty.textContent = "Nothing on the board yet. Add a group, or drag one in from the list on the left.";
    host.appendChild(empty);
    return;
  }
  // Narrow, one column is open at a time — so on arrival, or when the open one
  // has left the board, something has to be: the group this page was opened on
  // if it's up here, otherwise the first column.
  if (narrowBoard.matches) {
    const gone = narrowOpenId === null ? !narrowChosen : !live.includes(narrowOpenId);
    if (gone) setNarrowOpen(live.includes(GROUP_ID) ? GROUP_ID : live[0]);
  }
  live.forEach((id) => host.appendChild(boardPanel(byId.get(id))));

  host.scrollLeft = scrolledAcross;
  host.querySelectorAll(".board-panel").forEach((p) => {
    const body = p.querySelector(".board-panel-body");
    const at = scrolled.get(p.dataset.groupId);
    if (body && at) body.scrollTop = at;
  });
}

/**
 * Build one group column: a header you drag to rearrange, then its tabs as rows.
 * Collapsed, the column is only its header — a spine holding the group's place
 * in the order without spending width.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @returns {HTMLElement} The panel element.
 */
function boardPanel(g) {
  const done = g.tabs.filter((t) => t.done).length;
  const collapsed = isColumnCollapsed(g.id);
  const panel = document.createElement("section");
  panel.className = "board-panel" + (collapsed ? " is-collapsed" : "");
  panel.dataset.groupId = g.id;
  // Progress, painted up the spine's own height. `3/12` rotated ninety degrees
  // is something you decode; a fill is something you see.
  const pct = g.tabs.length ? Math.round((done / g.tabs.length) * 100) : 0;
  panel.style.setProperty("--spine-pct", `${pct}%`);
  panel.style.setProperty("--spine-color", GROUP_COLOR_HEX[g.color]);

  const head = document.createElement("div");
  head.className = "board-panel-head";
  head.draggable = true;
  head.title = `${g.name} — ${done}/${g.tabs.length} done`;

  // A button, not a bare chevron: folding a column has to be keyboard-reachable.
  const fold = boardHeadButton(
    collapsed ? "Expand column" : "Collapse column",
    `<svg class="board-panel-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`,
    () => toggleColumnCollapse(g.id)
  );
  fold.classList.add("board-panel-fold");
  fold.setAttribute("aria-expanded", String(!collapsed));

  const dot = document.createElement("span");
  dot.className = "board-panel-dot";
  dot.style.background = GROUP_COLOR_HEX[g.color];

  const name = document.createElement("span");
  name.className = "board-panel-name";
  name.textContent = g.name;

  const count = document.createElement("span");
  count.className = "board-panel-count";
  count.textContent = `${done}/${g.tabs.length}`;

  const actions = document.createElement("div");
  actions.className = "board-panel-actions";
  actions.append(
    boardHeadButton(
      "Add tabs to this group",
      `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
      () => openAddLinks(g.id)
    ),
    boardHeadButton(
      "Open this group on its own",
      `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/></svg>`,
      async () => { await setDetailView("list"); await switchGroup(g.id); }
    ),
    boardHeadButton(
      "Remove from board",
      `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
      () => removeFromBoard(g.id)
    )
  );

  head.append(fold, dot, name, count, actions);
  wirePanelDrag(panel, head, g.id);
  panel.appendChild(head);
  if (collapsed) {
    wireSpine(panel, g);
    return panel;
  }

  // The column's departure sits under its name: the board is where you compare
  // groups, and when each one leaves is the comparison that matters.
  const dep = document.createElement("div");
  dep.className = "board-panel-dep";
  const tiles = document.createElement("div");
  const flap = document.createElement("span");
  // A collection's column shows its last visit, as the rail and header do.
  if (g.deadline == null) {
    paintVisit(tiles, g.lastOpenedAt ?? null, "tiles", intro());
    paintVisit(flap, g.lastOpenedAt ?? null, "flap");
  } else {
    paintDeparture(tiles, g, "tiles", intro());
    paintDeparture(flap, g, "flap");
  }
  dep.append(tiles, flap);
  const segs = progressSegments(g);
  segs.style.setProperty("--seg-color", GROUP_COLOR_HEX[g.color]);
  dep.appendChild(segs);
  panel.appendChild(dep);

  const body = document.createElement("div");
  body.className = "board-panel-body";
  const undoneTabs = g.tabs.filter((t) => !t.done);
  const doneTabs = g.tabs.filter((t) => t.done);

  if (g.tabs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "board-panel-empty";
    empty.textContent = "No tabs in this group.";
    body.appendChild(empty);
  } else {
    // Only the undone run is reorderable — finished tabs are parked, not
    // arranged, and they fold away below into their own block.
    undoneTabs.forEach((tab) => body.appendChild(boardRow(g, tab, true)));
    if (doneTabs.length > 0) body.appendChild(boardDoneSection(g, doneTabs));
  }

  panel.appendChild(body);
  return panel;
}

/**
 * The folded "Done" block at the foot of a column. It exists only when the
 * group has finished tabs: an empty "0 done" row would be a permanent reminder
 * of nothing. Folded by default — done work is a record, not a workspace.
 * @param {import("../lib/models.js").TabGroup} g The column's group.
 * @param {import("../lib/models.js").SavedTab[]} tabs Its done tabs.
 * @returns {HTMLElement} The block.
 */
function boardDoneSection(g, tabs) {
  const key = `tabbit-board-done-${g.id}`;
  const open = localStorage.getItem(key) === "1";

  const wrap = document.createElement("div");
  wrap.className = "board-done" + (open ? " is-open" : "");

  const head = document.createElement("button");
  head.type = "button";
  head.className = "board-done-head";
  head.setAttribute("aria-expanded", String(open));
  head.innerHTML =
    `<svg class="board-done-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>` +
    `<span class="board-done-label">Done</span>` +
    `<span class="board-done-count mono">${tabs.length}</span>`;
  // Folding is pure display, so it toggles in place rather than repainting the
  // board — a repaint here would be a lot of work to end up looking identical.
  head.addEventListener("click", () => {
    const nowOpen = !wrap.classList.contains("is-open");
    wrap.classList.toggle("is-open", nowOpen);
    head.setAttribute("aria-expanded", String(nowOpen));
    localStorage.setItem(key, nowOpen ? "1" : "0");
  });

  const body = document.createElement("div");
  body.className = "board-done-body";
  tabs.forEach((tab) => body.appendChild(boardRow(g, tab, false)));

  wrap.append(head, body);
  return wrap;
}

/**
 * Build one small icon button for a column header. Explicitly not draggable, so
 * pressing it doesn't start dragging the column it sits in.
 * @param {string} label Tooltip and accessible name.
 * @param {string} svg Inline icon markup.
 * @param {() => void} onClick Click handler.
 * @returns {HTMLButtonElement} The button.
 */
function boardHeadButton(label, svg, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "board-panel-btn";
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.draggable = false;
  btn.innerHTML = svg;
  btn.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return btn;
}

/**
 * Fold or unfold a column, remembering it with the rest of the arrangement.
 * @param {string} groupId The column's group id.
 * @returns {Promise<void>}
 */
async function toggleColumnCollapse(groupId) {
  // Narrow, folding is an accordion rather than a per-column state: the window
  // has room for one open column, so unfolding this one folds the last one.
  if (narrowBoard.matches) {
    setNarrowOpen(narrowOpenId === groupId ? null : groupId);
  } else {
    const ids = isColumnCollapsed(groupId)
      ? settings.boardCollapsedIds.filter((id) => id !== groupId)
      : [...settings.boardCollapsedIds, groupId];
    settings = await updateSettings({ boardCollapsedIds: ids });
  }
  await renderBoard();
}

/**
 * Give a folded column the two jobs a 38px spine can still do: say what it is
 * holding when you hover it, and take tabs dragged in from another column. A
 * parked group you can still file into is parked; one you can't is filed away.
 * @param {HTMLElement} panel The collapsed panel.
 * @param {import("../lib/models.js").TabGroup} g Its group.
 * @returns {void}
 */
function wireSpine(panel, g) {
  panel.addEventListener("mouseenter", () => schedulePeek(panel, g));
  panel.addEventListener("mouseleave", hidePeek);
  // Keyboard users get the same look, without the dwell: focus is deliberate in
  // a way that passing the pointer over a spine is not.
  panel.addEventListener("focusin", () => showPeek(panel, g));
  panel.addEventListener("focusout", hidePeek);

  panel.addEventListener("dragover", (e) => {
    if (!dragBoardTab || dragBoardTab.groupId === g.id) return;
    e.preventDefault();
    // The board behind the spine appends whole groups; a tab is not one.
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    panel.classList.add("is-tab-target");
  });
  panel.addEventListener("dragleave", () => panel.classList.remove("is-tab-target"));
  panel.addEventListener("drop", (e) => {
    if (!dragBoardTab || dragBoardTab.groupId === g.id) return;
    e.preventDefault();
    e.stopPropagation();
    panel.classList.remove("is-tab-target");
    hidePeek();
    moveTabToGroup(dragBoardTab.groupId, g.id, dragBoardTab.tabId);
  });
}

/** How many undone tabs a spine's peek lists before it says "and N more". */
const PEEK_ROWS = 5;
/** Pending hover-dwell timer for the spine peek. */
let peekTimer = null;

/**
 * Show the peek after a short dwell, so sweeping the pointer across a row of
 * spines doesn't flash a card per spine.
 * @param {HTMLElement} panel The spine being hovered.
 * @param {import("../lib/models.js").TabGroup} g Its group.
 * @returns {void}
 */
function schedulePeek(panel, g) {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => showPeek(panel, g), 260);
}

/**
 * Show what a folded column is holding, beside its spine. Read-only and
 * click-through: it answers "is what I want in there?" without asking you to
 * unfold the column to find out.
 * @param {HTMLElement} panel The spine to sit beside.
 * @param {import("../lib/models.js").TabGroup} g Its group.
 * @returns {void}
 */
function showPeek(panel, g) {
  clearTimeout(peekTimer);
  const peek = document.getElementById("m-board-peek");
  const done = g.tabs.filter((t) => t.done).length;
  const undone = g.tabs.filter((t) => !t.done);

  peek.innerHTML = "";
  const head = document.createElement("div");
  head.className = "board-peek-head";
  const dot = document.createElement("span");
  dot.className = "board-panel-dot";
  dot.style.background = GROUP_COLOR_HEX[g.color];
  const name = document.createElement("span");
  name.className = "board-peek-name";
  name.textContent = g.name;
  const count = document.createElement("span");
  count.className = "board-peek-count mono";
  count.textContent = `${done}/${g.tabs.length}`;
  head.append(dot, name, count);
  peek.appendChild(head);

  if (undone.length === 0) {
    const empty = document.createElement("p");
    empty.className = "board-peek-empty";
    empty.textContent = g.tabs.length ? "Everything here is done." : "No tabs in this group.";
    peek.appendChild(empty);
  } else {
    undone.slice(0, PEEK_ROWS).forEach((t) => {
      const row = document.createElement("div");
      row.className = "board-peek-row";
      row.textContent = t.title;
      peek.appendChild(row);
    });
    if (undone.length > PEEK_ROWS) {
      const more = document.createElement("div");
      more.className = "board-peek-more";
      more.textContent = `and ${undone.length - PEEK_ROWS} more`;
      peek.appendChild(more);
    }
  }

  // Measured after it's on screen, because where it fits depends on how tall it
  // came out. Sits to the right of the spine unless that would leave the window,
  // and is nudged up rather than allowed to run off the bottom.
  peek.hidden = false;
  const spine = panel.getBoundingClientRect();
  const box = peek.getBoundingClientRect();
  const right = spine.right + 8;
  const left = right + box.width > window.innerWidth ? spine.left - 8 - box.width : right;
  peek.style.left = `${Math.max(8, left)}px`;
  peek.style.top = `${Math.max(8, Math.min(spine.top, window.innerHeight - box.height - 8))}px`;
}

/**
 * Hide the spine peek and cancel any pending one.
 * @returns {void}
 */
function hidePeek() {
  clearTimeout(peekTimer);
  const peek = document.getElementById("m-board-peek");
  if (peek) peek.hidden = true;
}

/**
 * Whether every column on the board is folded right now.
 * @returns {boolean}
 */
function allColumnsFolded() {
  return settings.boardGroupIds.length > 0 &&
    settings.boardGroupIds.every((id) => isColumnCollapsed(id));
}

/**
 * Reflect what the fold-all button would do next. It reads the board rather
 * than remembering a state, so per-column folds and the narrow accordion both
 * keep it honest.
 * @returns {void}
 */
function syncFoldAll() {
  const btn = document.getElementById("m-board-fold");
  if (btn.hidden) return;
  const folded = allColumnsFolded();
  btn.disabled = settings.boardGroupIds.length === 0;
  btn.classList.toggle("is-active", folded);
  btn.setAttribute("aria-pressed", String(folded));
  btn.title = folded ? "Unfold every column" : "Fold every column to a spine";
  document.getElementById("m-board-fold-label").textContent = folded ? "Unfold all" : "Fold all";
}

/**
 * Fold every column, or unfold them all if they already are. One click for what
 * is otherwise a click per column, in either direction.
 * @returns {Promise<void>}
 */
async function toggleFoldAll() {
  const unfold = allColumnsFolded();
  if (narrowBoard.matches) {
    // A narrow window can only ever unfold to one column, so "unfold all" here
    // means "open the first one".
    setNarrowOpen(unfold ? settings.boardGroupIds[0] ?? null : null);
  } else {
    settings = await updateSettings({
      boardCollapsedIds: unfold ? [] : [...settings.boardGroupIds],
    });
  }
  await renderBoard();
}

/**
 * Move a tab out of one group and into another. The one way tabs cross groups
 * on the board — dropped onto a folded column — so it carries an Undo: a drag
 * that lands one spine over is easy to do by accident.
 *
 * A tab being followed loses its follow: the worker untracks a browser tab
 * whose saved tab has left the group, and re-opening it from its new group
 * starts the link again.
 * @param {string} fromId The group the tab is leaving.
 * @param {string} toId The group it joins.
 * @param {string} tabId The tab to move.
 * @returns {Promise<void>}
 */
async function moveTabToGroup(fromId, toId, tabId) {
  if (fromId === toId) return;
  let moved = null;
  let fromIndex = -1;
  await updateGroup(fromId, (g) => {
    fromIndex = g.tabs.findIndex((t) => t.id === tabId);
    if (fromIndex === -1) return false;
    [moved] = g.tabs.splice(fromIndex, 1);
  });
  if (!moved) return;

  // `preDoneIndex` is a slot in the group the tab is leaving, so it means
  // nothing in the one it joins — but Undo has to be able to give it back.
  const priorPreDone = moved.preDoneIndex ?? null;
  moved.preDoneIndex = null;
  const target = await updateGroup(toId, (g) => { insertTab(g, moved); });
  /** Put the tab back where it was, exactly as it was. */
  const putBack = async () => {
    moved.preDoneIndex = priorPreDone;
    await updateGroup(fromId, (g) => {
      g.tabs.splice(Math.min(fromIndex, g.tabs.length), 0, moved);
    });
  };

  if (!target) {
    // The target group was deleted between the drag and the drop. Putting the
    // tab back is the only outcome that doesn't quietly lose it.
    await putBack();
    await render();
    return;
  }

  await render();
  showToast(`Moved "${moved.title}" to ${target.name}`, {
    actionLabel: "Undo",
    onAction: async () => {
      await updateGroup(toId, (g) => { g.tabs = g.tabs.filter((t) => t.id !== tabId); });
      await putBack();
      await render();
    },
  });
}

/**
 * Add a tab to a group in the place its state asks for: done tabs sink to the
 * bottom of a column, so an undone arrival lands at the end of the undone run
 * rather than below finished work.
 * @param {import("../lib/models.js").TabGroup} g The receiving group.
 * @param {import("../lib/models.js").SavedTab} tab The arriving tab.
 * @returns {void}
 */
function insertTab(g, tab) {
  const firstDone = g.tabs.findIndex((t) => t.done);
  if (tab.done || firstDone === -1) g.tabs.push(tab);
  else g.tabs.splice(firstDone, 0, tab);
}


/**
 * One tab row inside a board column: tick it off, drag it by its grip to
 * reorder, or click to open it.
 * @param {import("../lib/models.js").TabGroup} g The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @param {boolean} canDrag Whether this row can be reordered (undone tabs only).
 * @returns {HTMLElement} The row.
 */
function boardRow(g, tab, canDrag) {
  const row = document.createElement("div");
  row.className = "board-row" + (tab.done ? " done" : "");
  row.dataset.tabId = tab.id;
  row.title = `${tab.title}\n${hostOf(tab.url)}`;

  const check = document.createElement("input");
  check.type = "checkbox";
  check.className = "check";
  check.checked = !!tab.done;
  check.title = tab.done ? "Mark not done" : "Mark done";
  check.addEventListener("click", (e) => e.stopPropagation());
  check.addEventListener("change", async () => {
    const fresh = await getGroup(g.id);
    const target = fresh?.tabs.find((t) => t.id === tab.id);
    if (!target) return;
    // Ticking sinks the tab to the bottom of the column and remembers where it
    // came from, so unticking puts it back where you had it.
    await setTabDone(fresh, target, check.checked);
  });

  const fav = tabCardFavicon(tab);

  const title = document.createElement("span");
  title.className = "board-row-title";
  title.textContent = tab.title;

  row.append(check, fav, title);

  if (canDrag) {
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "board-row-grip";
    grip.title = "Drag, or use ↑/↓ to reorder";
    grip.setAttribute("aria-label", "Reorder tab — use arrow up or down");
    grip.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/></svg>`;
    row.appendChild(grip);
    wireBoardRowDrag(row, grip, g, tab);
    if (focusBoardGrip?.groupId === g.id && focusBoardGrip?.tabId === tab.id) {
      focusBoardGrip = null;
      requestAnimationFrame(() => grip.focus());
    }
  }

  row.addEventListener("click", async () => {
    const fresh = await getGroup(g.id);
    const target = fresh?.tabs.find((t) => t.id === tab.id);
    if (!fresh || !target) return;
    await openTrackedTabs(fresh, [target]);
    target.lastOpenedAt = Date.now();
    fresh.lastOpenedAt = target.lastOpenedAt;
    await upsertGroup(fresh);
    await render();
  });
  return row;
}

/**
 * Wire a board row for reordering. The row itself opens its tab on click, so it
 * only becomes draggable while the grip is held — the grip is the handle, the
 * row is the surface. Rows accept drops from their own column only, so a drag
 * inside a column can only ever reorder it; the one way out is a folded
 * column's spine, which files the tab into that group (see {@link wireSpine}).
 * @param {HTMLElement} row The row element.
 * @param {HTMLElement} grip Its drag handle.
 * @param {import("../lib/models.js").TabGroup} g The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The row's tab.
 * @returns {void}
 */
function wireBoardRowDrag(row, grip, g, tab) {
  grip.addEventListener("click", (e) => e.stopPropagation());
  grip.addEventListener("mousedown", () => { row.draggable = true; });
  grip.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); moveBoardTabKeyboard(g, tab, -1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); moveBoardTabKeyboard(g, tab, 1); }
  });

  row.addEventListener("dragstart", (e) => {
    dragBoardTab = { groupId: g.id, tabId: tab.id };
    // A peek left open would sit over the spines this drag is aiming at.
    hidePeek();
    row.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", tab.id); } catch { /* ignore */ }
  });
  row.addEventListener("dragend", () => {
    dragBoardTab = null;
    row.draggable = false;
    document.querySelectorAll(".board-row").forEach((r) =>
      r.classList.remove("is-dragging", "drop-before", "drop-after")
    );
    document.querySelectorAll(".board-panel.is-tab-target")
      .forEach((p) => p.classList.remove("is-tab-target"));
  });

  // Stop propagation throughout: the column underneath is itself a drop target
  // for whole groups, and must not read a tab drag as one.
  row.addEventListener("dragover", (e) => {
    if (!dragBoardTab || dragBoardTab.groupId !== g.id || dragBoardTab.tabId === tab.id) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = row.getBoundingClientRect();
    const after = e.clientY - rect.top > rect.height / 2;
    row.classList.toggle("drop-after", after);
    row.classList.toggle("drop-before", !after);
  });
  row.addEventListener("dragleave", () => {
    row.classList.remove("drop-before", "drop-after");
  });
  row.addEventListener("drop", (e) => {
    if (!dragBoardTab || dragBoardTab.groupId !== g.id || dragBoardTab.tabId === tab.id) return;
    e.preventDefault();
    e.stopPropagation();
    const after = row.classList.contains("drop-after");
    row.classList.remove("drop-before", "drop-after");
    reorderBoardTab(g.id, dragBoardTab.tabId, tab.id, after);
  });
}

/**
 * Move a tab next to another within its own group and persist it. Writes the
 * group's real tab order, so the list view and the popup see the same sequence.
 * @param {string} groupId The owning group.
 * @param {string} fromId The dragged tab id.
 * @param {string} toId The drop-target tab id.
 * @param {boolean} after Insert after the target (else before).
 * @returns {Promise<void>}
 */
async function reorderBoardTab(groupId, fromId, toId, after) {
  const group = await getGroup(groupId);
  if (!group) return;
  const from = group.tabs.findIndex((t) => t.id === fromId);
  if (from === -1) return;
  const [moved] = group.tabs.splice(from, 1);
  const target = group.tabs.findIndex((t) => t.id === toId);
  if (target === -1) { group.tabs.splice(from, 0, moved); return; }
  group.tabs.splice(after ? target + 1 : target, 0, moved);
  await upsertGroup(group);
  await render();
}

/**
 * Keyboard reorder inside a column: move a tab one slot up or down among its
 * undone siblings — the same set the grip drags across — keeping focus on it.
 * @param {import("../lib/models.js").TabGroup} g The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to move.
 * @param {number} dir -1 to move up, +1 to move down.
 * @returns {void}
 */
function moveBoardTabKeyboard(g, tab, dir) {
  const order = g.tabs.filter((t) => !t.done);
  const idx = order.findIndex((t) => t.id === tab.id);
  const targetIdx = idx + dir;
  if (idx === -1 || targetIdx < 0 || targetIdx >= order.length) return;
  focusBoardGrip = { groupId: g.id, tabId: tab.id };
  reorderBoardTab(g.id, tab.id, order[targetIdx].id, dir > 0);
}

/**
 * Drag a panel by its header to reorder the board.
 * @param {HTMLElement} panel The panel element.
 * @param {HTMLElement} head Its header (the drag handle).
 * @param {string} groupId The panel's group id.
 * @returns {void}
 */
function wirePanelDrag(panel, head, groupId) {
  head.addEventListener("dragstart", (e) => {
    dragPanelId = groupId;
    panel.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", groupId); } catch { /* ignore */ }
  });
  head.addEventListener("dragend", () => {
    dragPanelId = null;
    document.querySelectorAll(".board-panel").forEach((p) =>
      p.classList.remove("is-dragging", "drop-before", "drop-after")
    );
    document.getElementById("m-sidebar").classList.remove("is-drop-target");
  });

  panel.addEventListener("dragover", (e) => {
    // Accepts a panel being rearranged, or a group dragged in from the sidebar.
    // A tab being reordered inside this column is not either of those.
    if (dragBoardTab) return;
    if (!dragPanelId && !dragSidebarGroupId) return;
    const moving = dragPanelId ?? dragSidebarGroupId;
    if (moving === groupId) return;
    e.preventDefault();
    // The board behind this column is itself a drop target, and appends what it
    // is given. Aiming at a column is a request for a position, so the column
    // has to claim the drop rather than let it fall through and be appended.
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = panel.getBoundingClientRect();
    const after = e.clientX - rect.left > rect.width / 2;
    panel.classList.toggle("drop-after", after);
    panel.classList.toggle("drop-before", !after);
  });
  panel.addEventListener("dragleave", () => {
    panel.classList.remove("drop-before", "drop-after");
  });
  panel.addEventListener("drop", (e) => {
    if (dragBoardTab) return;
    const moving = dragPanelId ?? dragSidebarGroupId;
    if (!moving || moving === groupId) return;
    e.preventDefault();
    e.stopPropagation();
    panel.classList.remove("drop-before", "drop-after");
    const after = e.clientX - panel.getBoundingClientRect().left > panel.getBoundingClientRect().width / 2;
    moveOnBoard(moving, groupId, after);
  });
}

/**
 * Place a group next to another on the board, adding it if it wasn't there.
 * @param {string} movingId The group being placed.
 * @param {string} targetId The group to place it beside.
 * @param {boolean} after Place after the target rather than before.
 * @returns {Promise<void>}
 */
async function moveOnBoard(movingId, targetId, after) {
  const order = settings.boardGroupIds.filter((id) => id !== movingId);
  const at = order.indexOf(targetId);
  if (at === -1) return;
  order.splice(after ? at + 1 : at, 0, movingId);
  settings = await updateSettings({ boardGroupIds: order });
  await renderBoard();
  applyDetailView(tickGroup);
  // The drag may have come from the rail, which then has a group to mark.
  renderSidebar();
}

/**
 * Put a group on the board (at the end) and show the board.
 * @param {string} groupId The group to add.
 * @returns {Promise<void>}
 */
async function addToBoard(groupId) {
  if (settings.boardGroupIds.includes(groupId)) return;
  settings = await updateSettings({
    boardGroupIds: [...settings.boardGroupIds, groupId],
    detailView: "board",
  });
  await render();
}

/**
 * Take a group off the board. The group itself is untouched.
 * @param {string} groupId The group to remove.
 * @returns {Promise<void>}
 */
async function removeFromBoard(groupId) {
  settings = await updateSettings({
    boardGroupIds: settings.boardGroupIds.filter((id) => id !== groupId),
    // Don't remember a fold for a column that is no longer up — coming back
    // later, the group should arrive open.
    boardCollapsedIds: settings.boardCollapsedIds.filter((id) => id !== groupId),
  });
  await renderBoard();
  applyDetailView(tickGroup);
  renderSidebar();
}

/**
 * Fill and open the "Add group" popover with everything not already up.
 * @returns {Promise<void>}
 */
async function openBoardAdd() {
  const pop = document.getElementById("m-board-add-pop");
  const groups = await getGroups();
  const available = groups.filter(
    (g) => !g.archived && !settings.boardGroupIds.includes(g.id)
  );

  pop.innerHTML = "";
  if (available.length === 0) {
    const none = document.createElement("div");
    none.className = "board-panel-empty";
    none.textContent = "Every group is already on the board.";
    pop.appendChild(none);
  } else {
    for (const g of available) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "menu-item";
      item.innerHTML = `<span class="board-panel-dot" style="background:${GROUP_COLOR_HEX[g.color]}"></span>`;
      const label = document.createElement("span");
      label.textContent = g.name;
      item.appendChild(label);
      item.addEventListener("click", () => {
        document.getElementById("m-board-add-pop").hidden = true;
        addToBoard(g.id);
      });
      pop.appendChild(item);
    }
  }
  pop.hidden = false;
  document.getElementById("m-board-add").setAttribute("aria-expanded", "true");
}

// ============================================================
// Sidebar — every group, one click away
// ============================================================

/**
 * A section heading in the rail.
 * @param {string} label Sentence-case heading.
 * @returns {HTMLElement} The heading row.
 */
function sideSection(label) {
  const head = document.createElement("div");
  head.className = "side-head";
  head.innerHTML = `<span class="side-title">${escapeHtml(label)}</span>`;
  return head;
}

/**
 * Paint the sidebar from storage: active groups first (pinned, then most
 * recently opened), archived tucked underneath. The open group is highlighted.
 * @returns {Promise<void>}
 */
async function renderSidebar() {
  const list = document.getElementById("m-side-list");
  const groups = await getGroups();
  const sort = (arr) => arr.sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) ||
      (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt)
  );
  const active = groups.filter((g) => !g.archived);
  // Departures run soonest first, finished ones last — overdue ones are
  // earliest, so they lead. Pinning doesn't outrank a deadline; it still
  // orders the collections.
  const departures = active.filter((g) => g.deadline != null).sort((a, b) => compareDepartures(a, b));
  const collections = sort(active.filter((g) => g.deadline == null));
  // Only show the archived block if something is in it, or if the group you
  // are looking at is archived — otherwise the page isn't in its own list.
  const archived = sort(groups.filter((g) => g.archived));

  list.innerHTML = "";
  if (active.length === 0 && archived.length === 0) {
    const empty = document.createElement("p");
    empty.className = "side-empty";
    empty.textContent = "No other groups yet.";
    list.appendChild(empty);
    return;
  }
  if (departures.length) {
    list.appendChild(sideSection("Departures"));
    departures.forEach((g) => list.appendChild(sidebarItem(g, { due: true })));
  }
  if (collections.length) {
    list.appendChild(sideSection("Collections"));
    collections.forEach((g) => list.appendChild(sidebarItem(g, { visit: true })));
  }
  if (archived.length === 0) return;

  // Keep the block open if you're looking at an archived group — otherwise the
  // page you're on wouldn't appear in its own list.
  const open = sidebarArchivedOpen || archived.some((g) => g.id === GROUP_ID);

  const head = document.createElement("button");
  head.type = "button";
  head.className = "side-archived-head" + (open ? " is-open" : "");
  head.setAttribute("aria-expanded", String(open));
  head.innerHTML =
    `<svg class="side-archived-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>` +
    `<span>Archived</span><span class="side-count">${archived.length}</span>`;
  head.addEventListener("click", () => {
    sidebarArchivedOpen = !open;
    localStorage.setItem("tabbit-side-archived", sidebarArchivedOpen ? "1" : "0");
    renderSidebar();
  });
  list.appendChild(head);

  if (open) archived.forEach((g) => list.appendChild(sidebarItem(g, { archived: true })));
}

/**
 * One sidebar row.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {{archived?: boolean, due?: boolean, visit?: boolean}} [opts] Whether
 *   it belongs to the archived block, and whether to lead with its departure
 *   countdown or (a collection) the time since its last visit.
 * @returns {HTMLElement} The row button.
 */
function sidebarItem(g, { archived = false, due = false, visit = false } = {}) {
  const done = g.tabs.filter((t) => t.done).length;
  const onBoard = settings.boardGroupIds.includes(g.id);
  // On the board, no single group is what you are looking at — so nothing in
  // the rail should claim to be the current one.
  const current = g.id === GROUP_ID && !isBoard();

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "side-item" +
    (current ? " is-active" : "") +
    (archived ? " is-archived" : "") +
    (onBoard ? " is-on-board" : "");
  btn.setAttribute("aria-current", String(current));
  btn.dataset.groupId = g.id;
  btn.title = `${g.name} — ${done}/${g.tabs.length} done` +
    (onBoard ? "\nOn the board — drag its column back here to take it off" : "");

  const dueEl = document.createElement("span");
  dueEl.className = "side-due";
  if (due) paintDeparture(dueEl, g, "short", intro());
  else if (visit) paintVisit(dueEl, g.lastOpenedAt ?? null, "short", intro());
  const lead = due || visit ? [dueEl] : [];

  const dot = document.createElement("span");
  dot.className = "side-dot";
  dot.style.background = GROUP_COLOR_HEX[g.color];

  const name = document.createElement("span");
  name.className = "side-name";
  name.textContent = g.name;

  const count = document.createElement("span");
  count.className = "side-count";
  count.textContent = `${done}/${g.tabs.length}`;

  if (onBoard) {
    const pip = document.createElement("span");
    pip.className = "side-onboard";
    pip.innerHTML = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="16" rx="1"/></svg>`;
    btn.append(...lead, dot, name, pip, count);
  } else {
    btn.append(...lead, dot, name, count);
  }

  btn.addEventListener("click", async () => {
    // From the board, picking a group means "show me this one" — so it also
    // leaves board mode. Otherwise the click would appear to do nothing.
    if (isBoard()) await setDetailView("list");
    await switchGroup(g.id);
  });

  // Groups can be dragged from the rail onto the board — but only the ones that
  // aren't already up there. Dragging a duplicate in has nowhere to land.
  btn.draggable = !onBoard;
  btn.addEventListener("dragstart", (e) => {
    dragSidebarGroupId = g.id;
    e.dataTransfer.effectAllowed = "copy";
    try { e.dataTransfer.setData("text/plain", g.id); } catch { /* ignore */ }
  });
  btn.addEventListener("dragend", () => {
    dragSidebarGroupId = null;
    document.querySelectorAll(".board-panel").forEach((p) =>
      p.classList.remove("drop-before", "drop-after")
    );
    document.getElementById("m-board").classList.remove("is-drop-target");
  });
  return btn;
}

/**
 * Open a different group in place. The whole point of the sidebar is not
 * needing another browser tab, so this swaps the page's state and rewrites the
 * URL rather than navigating — a refresh or bookmark still lands correctly.
 * @param {string} id The group to open.
 * @returns {Promise<void>}
 */
async function switchGroup(id) {
  if (!id || id === GROUP_ID) return;
  GROUP_ID = id;
  history.replaceState(null, "", `?groupId=${encodeURIComponent(id)}`);

  // Per-group view state doesn't carry across.
  closeDrawer();
  closeAnyPopover();
  tabQuery = "";
  const search = document.getElementById("m-search");
  search.value = "";
  document.getElementById("m-search-clear").hidden = true;

  await render({ seedEdits: true });
  document.querySelector(".side-item.is-active")?.scrollIntoView({ block: "nearest" });
}

/**
 * Pick a colour no existing group is using, so a new group is distinguishable
 * at a glance. Falls back to the first colour once they're all taken.
 * @param {import("../lib/models.js").TabGroup[]} groups The existing groups.
 * @returns {string} A colour key.
 */
function nextFreeColor(groups) {
  const used = new Set(groups.map((g) => g.color));
  return (GROUP_COLORS.find((c) => !used.has(c.key)) ?? GROUP_COLORS[0]).key;
}

/**
 * Create an empty group and drop straight into naming it. Creating a group used
 * to be popup-only, so the detail page couldn't make anything; tabs go in
 * afterwards via the quick-add row or by saving a window.
 * @returns {Promise<void>}
 */
async function createEmptyGroup() {
  const groups = await getGroups();
  const group = createTabGroup({
    name: "New group",
    color: nextFreeColor(groups),
    reminderMode: settings.defaultMode,
    reminderCount: settings.defaultReminderCount,
    tabs: [],
  });
  await upsertGroup(group);
  GROUP_ID = null;               // force switchGroup to treat this as a change
  await switchGroup(group.id);
  document.getElementById("m-title").click();  // open the rename input
}

/**
 * Snapshot every ordinary tab in this window into a new group and close them.
 * Extension pages are skipped by the http(s) filter, so this page survives —
 * which is what you want, since it's where the new group appears.
 * @returns {Promise<void>}
 */
async function saveThisWindow() {
  const open = await chrome.tabs.query({ currentWindow: true });
  const targets = open.filter((t) => /^https?:/.test(t.url ?? ""));
  if (targets.length === 0) {
    showToast("No saveable tabs in this window");
    return;
  }

  const savedTabs = targets.map((t) => {
    const st = createSavedTab(t);
    st.previewKey = previewKeyForUrl(t.url);
    return st;
  });
  const groups = await getGroups();
  const group = createTabGroup({
    name: `Window · ${formatDate(Date.now())}`,
    color: nextFreeColor(groups),
    reminderMode: settings.defaultMode,
    reminderCount: settings.defaultReminderCount,
    tabs: savedTabs,
  });

  await pinPreviews(savedTabs.map((t) => t.previewKey));
  await chrome.tabs.remove(targets.map((t) => t.id));
  await upsertGroup(group);

  GROUP_ID = null;
  await switchGroup(group.id);
  showToast(`Saved ${savedTabs.length} tab${savedTabs.length === 1 ? "" : "s"}`);
}

/**
 * Show or hide the sidebar, remembering the choice. Cosmetic, so localStorage.
 * @param {boolean} [show] Force a state; omit to toggle.
 * @returns {void}
 */
function toggleSidebar(show) {
  const bar = document.getElementById("m-sidebar");
  const open = show ?? bar.hidden;
  bar.hidden = !open;
  document.getElementById("m-side-toggle").setAttribute("aria-expanded", String(open));
  localStorage.setItem("tabbit-sidebar", open ? "1" : "0");
}

// ============================================================
// Command palette — search every group
// ============================================================

/** Results currently listed in the palette, in display order. */
let paletteHits = [];
/** Index of the highlighted result. */
let paletteCursor = 0;

/**
 * Open the palette and focus it. Groups are read once per open — cheap, and it
 * guarantees the results reflect storage rather than this page's snapshot.
 * @returns {Promise<void>}
 */
async function openPalette() {
  const pal = document.getElementById("m-palette");
  const input = document.getElementById("m-palette-input");
  pal.hidden = false;
  input.value = "";
  await runPaletteSearch("");
  input.focus();
}

/**
 * Close the palette.
 * @returns {void}
 */
function closePalette() {
  document.getElementById("m-palette").hidden = true;
  paletteHits = [];
  paletteCursor = 0;
}

/**
 * Search every group for a query and paint the results. With no query the
 * palette lists the groups, so it doubles as a switcher.
 * @param {string} query The raw query text.
 * @returns {Promise<void>}
 */
async function runPaletteSearch(query) {
  const q = query.trim().toLowerCase();
  const groups = await getGroups();
  const hits = [];

  for (const g of groups) {
    if (!q || g.name.toLowerCase().includes(q)) {
      hits.push({ kind: "group", group: g, score: g.name.toLowerCase().startsWith(q) ? 0 : 1 });
    }
  }
  if (q) {
    for (const g of groups) {
      for (const tab of g.tabs) {
        const title = tab.title.toLowerCase();
        const host = hostOf(tab.url).toLowerCase();
        const url = tab.url.toLowerCase();
        const note = (tab.note ?? "").toLowerCase();
        // Rank by where the match landed: a title beats a host beats a buried
        // note, so the obvious result is the one under the cursor.
        let score = null;
        if (title.startsWith(q)) score = 2;
        else if (title.includes(q)) score = 3;
        else if (host.includes(q)) score = 4;
        else if (url.includes(q)) score = 5;
        else if (note.includes(q)) score = 6;
        if (score !== null) hits.push({ kind: "tab", group: g, tab, score });
      }
    }
  }

  hits.sort((a, b) => a.score - b.score);
  paletteHits = hits.slice(0, 50);
  paletteCursor = 0;
  paintPalette();
}

/**
 * Render the palette's result list.
 * @returns {void}
 */
function paintPalette() {
  const host = document.getElementById("m-palette-results");
  host.innerHTML = "";

  if (paletteHits.length === 0) {
    const empty = document.createElement("p");
    empty.className = "palette-empty";
    empty.textContent = "Nothing matched.";
    host.appendChild(empty);
    return;
  }

  let lastKind = null;
  paletteHits.forEach((hit, i) => {
    if (hit.kind !== lastKind) {
      const label = document.createElement("div");
      label.className = "palette-section";
      label.textContent = hit.kind === "group" ? "Groups" : "Tabs";
      host.appendChild(label);
      lastKind = hit.kind;
    }
    host.appendChild(paletteRow(hit, i));
  });
}

/**
 * Build one palette result row.
 * @param {{kind: string, group: import("../lib/models.js").TabGroup, tab?: import("../lib/models.js").SavedTab}} hit The result.
 * @param {number} index Its position in {@link paletteHits}.
 * @returns {HTMLElement} The row button.
 */
function paletteRow(hit, index) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "palette-item" + (index === paletteCursor ? " is-cursor" : "");
  row.dataset.index = String(index);

  const dot = document.createElement("span");
  dot.className = "palette-dot";
  dot.style.background = GROUP_COLOR_HEX[hit.group.color];

  const text = document.createElement("span");
  text.className = "palette-text";
  const title = document.createElement("span");
  title.className = "palette-title";
  const sub = document.createElement("span");
  sub.className = "palette-sub";

  if (hit.kind === "group") {
    const done = hit.group.tabs.filter((t) => t.done).length;
    title.textContent = hit.group.name;
    sub.textContent = `${done}/${hit.group.tabs.length} done${hit.group.archived ? " · archived" : ""}`;
    text.append(title, sub);
    row.append(dot, text);
  } else {
    title.textContent = hit.tab.title;
    sub.textContent = hostOf(hit.tab.url);
    text.append(title, sub);
    const badge = document.createElement("span");
    badge.className = "palette-group";
    badge.textContent = hit.group.name;
    row.append(dot, text, badge);
  }

  row.addEventListener("click", () => activatePaletteHit(index));
  row.addEventListener("mousemove", () => {
    if (paletteCursor === index) return;
    paletteCursor = index;
    document.querySelectorAll(".palette-item").forEach((el) => {
      el.classList.toggle("is-cursor", Number(el.dataset.index) === index);
    });
  });
  return row;
}

/**
 * Act on a result: open a tab, or switch to a group.
 * @param {number} index The result index.
 * @returns {Promise<void>}
 */
async function activatePaletteHit(index) {
  const hit = paletteHits[index];
  if (!hit) return;
  closePalette();

  if (hit.kind === "group") {
    await switchGroup(hit.group.id);
    return;
  }
  // Open through the group it belongs to, so follow-navigation still links it.
  const fresh = await getGroup(hit.group.id);
  const tab = fresh?.tabs.find((t) => t.id === hit.tab.id);
  if (!fresh || !tab) return;
  await openTrackedTabs(fresh, [tab]);
  tab.lastOpenedAt = Date.now();
  fresh.lastOpenedAt = tab.lastOpenedAt;
  await upsertGroup(fresh);
  if (fresh.id === GROUP_ID) await render();
}

/**
 * Move the palette cursor and keep it in view.
 * @param {number} delta +1 or -1.
 * @returns {void}
 */
function movePaletteCursor(delta) {
  if (paletteHits.length === 0) return;
  paletteCursor = (paletteCursor + delta + paletteHits.length) % paletteHits.length;
  document.querySelectorAll(".palette-item").forEach((el) => {
    const on = Number(el.dataset.index) === paletteCursor;
    el.classList.toggle("is-cursor", on);
    if (on) el.scrollIntoView({ block: "nearest" });
  });
}

/**
 * Wire the palette's trigger, input, and keyboard handling.
 * @returns {void}
 */
function wirePalette() {
  const input = document.getElementById("m-palette-input");
  document.getElementById("m-palette").addEventListener("click", (e) => {
    if (e.target.id === "m-palette") closePalette();
  });

  let debounce = null;
  input.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => runPaletteSearch(input.value), 90);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); movePaletteCursor(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); movePaletteCursor(-1); }
    else if (e.key === "Enter") { e.preventDefault(); activatePaletteHit(paletteCursor); }
  });
}

// ============================================================
// Header — rename, colour, overflow menu, settings panel
// ============================================================

/**
 * Wire click-to-rename on the page title. The heading swaps for an input in
 * place; Enter or blur commits, Escape abandons. Renaming a group is common
 * enough to be one click, and rare enough not to deserve a permanent field.
 * @returns {void}
 */
function wireRename() {
  const title = document.getElementById("m-title");
  const input = document.getElementById("m-title-input");

  const open = () => {
    // The board's title is a mode label, not a group name — nothing to rename.
    if (isBoard()) return;
    input.value = tickGroup?.name ?? title.textContent;
    title.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  };
  const close = () => {
    input.hidden = true;
    title.hidden = false;
  };
  const commit = async () => {
    const next = input.value.trim();
    close();
    if (!next || !tickGroup || next === tickGroup.name) return;
    const group = await loadGroup();
    if (!group) return;
    group.name = next;
    await upsertGroup(group);
    await render({ seedEdits: true });
  };

  title.addEventListener("click", open);
  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commit(); }
    if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  input.addEventListener("blur", commit);
}

/**
 * Wire the colour picker and overflow menu popovers: each toggles from its own
 * button, and any click elsewhere closes both.
 * @returns {void}
 */
function wirePopovers() {
  const pairs = [
    ["m-color", "m-color-pop"],
    ["m-more", "m-menu"],
  ];
  for (const [btnId, popId] of pairs) {
    const btn = document.getElementById(btnId);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = document.getElementById(popId);
      const opening = pop.hidden;
      closeAnyPopover();
      pop.hidden = !opening;
      btn.setAttribute("aria-expanded", String(opening));
      if (opening && popId === "m-menu") pop.querySelector(".menu-item")?.focus({ preventScroll: true });
    });
    document.getElementById(popId).addEventListener("click", (e) => e.stopPropagation());
  }
  const menu = document.getElementById("m-menu");
  menu.addEventListener("keydown", (e) => menuKeydown(e, menu, () => {
    closeAnyPopover();
    document.getElementById("m-more").focus();
  }));
  document.addEventListener("click", () => closeAnyPopover());
}

/**
 * Close every open popover.
 * @returns {boolean} True if something was actually closed.
 */
function closeAnyPopover() {
  let closed = false;
  for (const [btnId, popId] of [["m-color", "m-color-pop"], ["m-more", "m-menu"]]) {
    const pop = document.getElementById(popId);
    if (!pop.hidden) {
      pop.hidden = true;
      document.getElementById(btnId).setAttribute("aria-expanded", "false");
      closed = true;
    }
  }
  return closed;
}

/**
 * Expand or collapse the settings panel behind the summary line. The reminder
 * calendar and stats render only while it's open — they walk every preview in
 * IndexedDB, which is wasted work for a panel nobody is looking at.
 * @returns {void}
 */
function toggleSettings() {
  const btn = document.getElementById("m-summary");
  const panel = document.getElementById("m-settings");
  const opening = panel.hidden;
  panel.hidden = !opening;
  btn.setAttribute("aria-expanded", String(opening));
  if (opening && tickGroup) {
    renderInfoPanel(tickGroup);
    panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

/**
 * Whether the settings panel is currently expanded.
 * @returns {boolean}
 */
function isSettingsOpen() {
  return !document.getElementById("m-settings").hidden;
}

/**
 * Build the one-line summary of everything hidden in the settings panel, so the
 * collapsed state still tells you what the group is set to.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {string} A "·"-separated summary.
 */
function summaryText(group) {
  const parts = [];
  parts.push(group.deadline ? `Due ${formatDate(group.deadline)}` : "No deadline");
  if (group.deadline && group.reminderCount > 0) {
    parts.push(`${group.reminderCount} reminder${group.reminderCount === 1 ? "" : "s"}`);
    parts.push(MODES[group.reminderMode]?.label ?? group.reminderMode);
  }
  if (group.repeat && group.repeat !== "none") {
    parts.push(`Repeats ${(REPEATS[group.repeat]?.label ?? group.repeat).toLowerCase()}`);
  }
  // Following isn't summarised here: the chip beside this line shows it.
  if (group.pinned) parts.push("Pinned");
  if (group.tags.length) parts.push(group.tags.map((t) => `#${t}`).join(" "));
  return parts.join("  ·  ");
}

/** Reminder count bounds, mirrored by the stepper and saveEdits clamp. */
const COUNT_MIN = 0;
const COUNT_MAX = 10;

/**
 * Nudge the reminder-count stepper by `delta`, clamped to [COUNT_MIN, COUNT_MAX].
 * @param {number} delta +1 or -1.
 * @returns {void}
 */
function stepCount(delta) {
  const input = document.getElementById("m-count");
  const next = Math.max(COUNT_MIN, Math.min(COUNT_MAX, (Number(input.value) || 0) + delta));
  input.value = String(next);
  syncCountStepper();
}

/**
 * Reflect the current count in the stepper: disable +/- at the bounds.
 * @returns {void}
 */
function syncCountStepper() {
  const n = Number(document.getElementById("m-count").value) || 0;
  document.getElementById("m-count-dec").disabled = n <= COUNT_MIN;
  document.getElementById("m-count-inc").disabled = n >= COUNT_MAX;
}

/**
 * Read the open group from storage, or close if it no longer exists.
 * @returns {Promise<import("../lib/models.js").TabGroup|null>}
 */
async function loadGroup() {
  const g = await getGroup(GROUP_ID);
  if (!g) window.close();
  return g;
}

/**
 * Repaint the page from storage.
 * @param {{seedEdits?: boolean}} [opts] When true, also seed the edit inputs.
 * @returns {Promise<void>}
 */
async function render({ seedEdits = false } = {}) {
  const group = await loadGroup();
  if (!group) return;

  document.getElementById("m-color").style.background = GROUP_COLOR_HEX[group.color];
  document.getElementById("m-title").textContent = group.name;
  document.getElementById("m-tabs-badge").textContent = `${group.tabs.length} tabs`;
  document.getElementById("m-summary-text").textContent = summaryText(group);
  // Follow saves on the spot, so both its controls mirror storage on every
  // render rather than holding an unsaved edit like the rest of the panel.
  const following = !!group.followNavigation;
  const chip = document.getElementById("m-follow-chip");
  chip.setAttribute("aria-pressed", String(following));
  chip.title = following
    ? "Saved links move with you as you browse on the same site. Click to stop."
    : "Browse on from a reopened tab and its saved link moves with you (same site only, always revertible).";
  document.getElementById("m-follow-chip-label").textContent = following ? "Following navigation" : "Follow navigation";
  document.getElementById("m-follow").checked = following;

  // Reflect the group in the browser tab's own favicon, so the tab strip is
  // recognizable instead of showing the raw modal URL. The title is set later,
  // by applyDetailView, which knows whether the board or a group is showing.
  setFavicon(group.color);
  // Placeholder thumbnails are tinted with the group's colour (see loadThumb).
  document.documentElement.style.setProperty("--group-tint", GROUP_COLOR_HEX[group.color] ?? "");

  // The drawer is closed at rest — nothing is selected until the user asks.
  if (selectedTabId && !group.tabs.some((t) => t.id === selectedTabId)) {
    closeDrawer();
  }

  // Header status: progress + departure board, or — for a collection, which
  // has nowhere to be by any time — what kind it is and its last visit.
  const doneCount = group.tabs.filter((t) => t.done).length;
  const total = group.tabs.length;
  const collection = group.deadline == null;
  const flap = document.getElementById("m-dep-flap");
  const tiles = document.getElementById("m-dep-tiles");
  tickGroup = group;
  if (collection) {
    const kind = group.followNavigation ? "follows navigation" : "bookmarks";
    document.getElementById("m-progress-label").textContent = "Collection";
    document.getElementById("m-progress-text").textContent =
      `${total} ${total === 1 ? "tab" : "tabs"} · ${kind}`;
    document.getElementById("m-progress").replaceChildren();
    paintVisit(flap, group.lastOpenedAt ?? null, "flap");
    paintVisit(tiles, group.lastOpenedAt ?? null, "tiles", intro());
    paintVisit(document.getElementById("m-dep-label"), group.lastOpenedAt ?? null, "spoken");
  } else {
    document.getElementById("m-progress-label").textContent = "Progress";
    document.getElementById("m-progress-text").textContent = `${doneCount} / ${total} done`;
    document.getElementById("m-progress").replaceChildren(progressSegments(group));
    paintDeparture(flap, group, "flap");
    paintDeparture(tiles, group, "tiles", intro());
    // Clear any visit marks, or the ticker would repaint a last-visit over it.
    const label = document.getElementById("m-dep-label");
    delete label.dataset.visitAs;
    delete label.dataset.visitAt;
    label.textContent = departureTime(group.deadline);
  }

  // Edit fields — only seed on initial open so re-renders triggered by tab
  // actions don't clobber the user's unsaved edits.
  if (seedEdits) {
    edit.color = group.color;
    edit.mode = group.reminderMode;
    edit.tags = [...(group.tags ?? [])];
    document.getElementById("m-deadline").value = toLocalDatetimeInput(group.deadline);
    document.getElementById("m-count").value = String(group.reminderCount);
    buildRepeatSelect(group.repeat);
    syncCountStepper();
    buildSwatches();
    buildModeToggle();
    buildTags();
  }

  // "Continue" is meaningless once everything is ticked off. A following
  // collection resumes the tab you were last in instead; a bookmark collection
  // has no order to continue in, so it offers a random pick as its main action.
  const cont = document.getElementById("m-continue");
  const contLabel = document.getElementById("m-continue-label");
  const random = document.getElementById("m-random");
  if (collection) {
    const resume = group.followNavigation ? resumeTab(group) : null;
    headActions = { cont: !!resume, random: true };
    cont.disabled = !resume;
    contLabel.textContent = resume ? `Resume ${clip(resume.title, 24)}` : "Continue";
    cont.title = resume ? `Open "${resume.title}"` : "";
    random.disabled = group.tabs.length === 0;
    random.classList.toggle("btn-head-primary", !resume);
    random.classList.toggle("btn-head-ghost", !!resume);
  } else {
    const nextUp = nextUndoneTab(group);
    headActions = { cont: true, random: false };
    cont.disabled = !nextUp;
    contLabel.textContent = "Continue";
    cont.title = nextUp ? `Open "${nextUp.title}"` : "Every tab in this group is done";
  }
  applyHeadActions();

  // The tabs: duplicate banner + cards (sorted, then text-filtered)
  renderDupeBanner(group);
  renderRediscover(group);
  const visible = sortedTabs(group).filter((t) => matchesQuery(t));
  document.getElementById("m-tabs-count").textContent =
    tabQuery ? `${visible.length} / ${total}` : `${total} total`;
  const tabsHost = document.getElementById("m-tabs");
  const tabStyle = settings.modalTabStyle;
  tabsHost.className = "tabs-stack" +
    (tabStyle !== "thumb" ? " is-compact" : "") +
    (tabStyle === "minimal" ? " is-minimal" : "") +
    (tabStyle === "timetable" ? " is-timetable" : "");
  tabsHost.innerHTML = "";
  if (visible.length === 0) {
    const empty = document.createElement("div");
    empty.className = "tabs-empty";
    empty.textContent = total === 0 ? "No tabs in this group yet." : "No tabs match your filter.";
    tabsHost.appendChild(empty);
  } else {
    const inProgress = visible.filter((t) => !t.done);
    const done = visible.filter((t) => t.done);
    // Dragging only makes sense in the in-progress section, in manual, unfiltered order.
    const canDrag = sortMode === "manual" && !tabQuery;
    // Both headers always render when the group has tabs, even at zero — they
    // are the drop targets for changing a tab's state, and a target that only
    // appears once you've already ticked something is no use.
    tabsHost.appendChild(renderTabSection(group, "inprogress", "In progress", inProgress, canDrag, inProgress.length > 0));
    tabsHost.appendChild(renderTabSection(group, "done", "Done", done, canDrag, inProgress.length === 0));
  }

  // Repaint the panel whenever it's on screen — pinned it's always on screen.
  if (selectedTabId || (drawerPinned && pinFits())) renderDetailPane(group);

  applyDetailView(group);
  if (isBoard()) await renderBoard();

  renderControlsCard(group);
  renderSidebar();
  // Schedule + stats walk every tab's cached preview, so they render only while
  // the settings panel is expanded.
  if (isSettingsOpen()) renderInfoPanel(group);
}

/**
 * Render the settings panel's read-only halves (reminder schedule + stats).
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderInfoPanel(group) {
  renderScheduleCard(group);
  renderStatsCard(group);
}

/**
 * Fill the repeat dropdown and select the group's current cycle.
 * @param {string} current The group's repeat key.
 * @returns {void}
 */
function buildRepeatSelect(current) {
  const select = document.getElementById("m-repeat");
  select.innerHTML = "";
  for (const r of Object.values(REPEATS)) {
    const opt = document.createElement("option");
    opt.value = r.key;
    opt.textContent = r.label;
    select.appendChild(opt);
  }
  select.value = REPEATS[current] ? current : "none";
}

/**
 * Render the color swatches inside the edit block.
 * @returns {void}
 */
function buildSwatches() {
  const wrap = document.getElementById("m-colors");
  wrap.innerHTML = "";
  GROUP_COLORS.forEach((c) => {
    // A button, not a div: the color choice has to be reachable by keyboard.
    const el = document.createElement("button");
    el.type = "button";
    el.className = "swatch" + (c.key === edit.color ? " is-active" : "");
    el.style.background = c.hex;
    el.title = c.label;
    el.setAttribute("aria-label", `${c.label} group color`);
    el.setAttribute("aria-pressed", String(c.key === edit.color));
    // Direct manipulation: picking a colour from the popover applies it now
    // rather than waiting for a Save button on a panel you may not have open.
    el.addEventListener("click", async () => {
      edit.color = c.key;
      closeAnyPopover();
      const group = await loadGroup();
      if (!group) return;
      group.color = c.key;
      await upsertGroup(group);
      await render();
    });
    wrap.appendChild(el);
  });
}

/**
 * Render the reminder-mode toggle. Each button carries a `title` tooltip
 * describing when its reminders fire.
 * @returns {void}
 */
function buildModeToggle() {
  const wrap = document.getElementById("m-mode");
  wrap.innerHTML = "";
  Object.values(MODES).forEach((m) => {
    const btn = document.createElement("button");
    btn.className = "toggle-opt" + (m.key === edit.mode ? " is-active" : "");
    btn.textContent = m.label;
    btn.title = m.description;
    btn.addEventListener("click", () => {
      edit.mode = m.key;
      wrap.querySelectorAll(".toggle-opt").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
    });
    wrap.appendChild(btn);
  });
}

/**
 * Render the editable tag chips and wire the add-tag input. Tags are held in
 * `edit.tags` until the user saves.
 * @returns {void}
 */
function buildTags() {
  const chips = document.getElementById("m-tags");
  chips.innerHTML = "";
  edit.tags.forEach((tag) => {
    const chip = document.createElement("span");
    chip.className = "tag-chip";
    chip.innerHTML = `<span>${escapeHtml(tag)}</span>`;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "tag-chip-x";
    x.title = "Remove tag";
    x.innerHTML = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    x.addEventListener("click", () => {
      edit.tags = edit.tags.filter((t) => t !== tag);
      buildTags();
    });
    chip.appendChild(x);
    chips.appendChild(chip);
  });

  const input = document.getElementById("m-tag-input");
  // Re-bind cleanly each render: replace the node to drop old listeners.
  const fresh = input.cloneNode(true);
  input.replaceWith(fresh);
  fresh.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTagFromInput(fresh);
    } else if (e.key === "Backspace" && !fresh.value && edit.tags.length) {
      edit.tags = edit.tags.slice(0, -1);
      buildTags();
      document.getElementById("m-tag-input").focus();
    }
  });
  fresh.addEventListener("blur", () => addTagFromInput(fresh));
}

/**
 * Commit the text in the tag input as a new tag (deduped, trimmed, capped).
 * @param {HTMLInputElement} input The tag input element.
 * @returns {void}
 */
function addTagFromInput(input) {
  const tag = input.value.trim().replace(/,+$/, "").trim();
  input.value = "";
  if (!tag) return;
  if (edit.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return;
  if (edit.tags.length >= 8) return;
  edit.tags.push(tag);
  buildTags();
  document.getElementById("m-tag-input").focus();
}

/**
 * Persist edit-form values and reschedule reminders if needed.
 * @returns {Promise<void>}
 */
async function saveEdits() {
  const group = await loadGroup();
  if (!group) return;

  // Flush any tag text the user typed but didn't commit before hitting Save.
  addTagFromInput(document.getElementById("m-tag-input"));

  const deadlineStr = document.getElementById("m-deadline").value;
  const count = Math.max(COUNT_MIN, Math.min(COUNT_MAX, Number(document.getElementById("m-count").value) || 0));
  const newDeadline = deadlineStr ? new Date(deadlineStr).getTime() : null;

  const deadlineChanged = newDeadline !== group.deadline;
  const reminderChanged = count !== group.reminderCount || edit.mode !== group.reminderMode;

  group.color = edit.color;
  group.deadline = newDeadline;
  group.reminderCount = count;
  group.reminderMode = edit.mode;
  group.tags = [...edit.tags];
  // followNavigation is left as stored: its controls save themselves (setFollow).

  const repeat = document.getElementById("m-repeat").value;
  // Starting a cycle now anchors it to today, so a group set to "weekly" on a
  // Thursday resets on Thursdays rather than from whenever it was created.
  if (repeat !== group.repeat) {
    group.repeat = repeat;
    group.lastResetAt = repeat === "none" ? null : Date.now();
  }
  await upsertGroup(group);

  if (deadlineChanged || reminderChanged) {
    await chrome.runtime.sendMessage({ type: "CLEAR_REMINDERS", groupId: group.id });
    if (group.deadline && group.reminderCount > 0) {
      await chrome.runtime.sendMessage({ type: "SCHEDULE_REMINDERS", group });
    }
  }

  flashButton("m-save-edits", "Saved");
  await render();
}

// ============================================================
// Middle column — compact tab cards
// ============================================================

/**
 * Render one tab card: thumb, title, host, done checkbox, reorder grip.
 * Clicking anywhere outside the checkbox/grip selects the tab.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to render.
 * @param {boolean} draggable Whether this card can be drag-reordered.
 * @param {number} [index] Position in its section, for the timetable's No. column.
 * @returns {HTMLElement} The card element.
 */
function renderTabCard(group, tab, draggable, index = 0) {
  const card = document.createElement("div");
  card.dataset.tabId = tab.id;
  card.className =
    "tab-card" +
    (tab.done ? " done" : "") +
    (tab.id === selectedTabId ? " is-selected" : "");
  card.addEventListener("click", () => selectTab(tab.id));

  wireDragSource(card, tab);
  if (draggable) wireReorderTarget(card, group, tab);

  const check = document.createElement("input");
  check.type = "checkbox";
  check.className = "check";
  check.checked = !!tab.done;
  check.title = "Mark done";
  check.addEventListener("click", (e) => e.stopPropagation());
  check.addEventListener("change", () => setTabDone(group, tab, check.checked));

  // Visual: a screenshot thumbnail in "thumb" style, a small favicon otherwise.
  const style = settings.modalTabStyle;
  let visual;
  if (style === "thumb") {
    visual = document.createElement("div");
    visual.className = "tab-card-thumb";
    loadThumb(visual, tab);
  } else {
    visual = tabCardFavicon(tab);
  }

  const body = document.createElement("div");
  body.className = "tab-card-body";
  // Single metadata row: host, then the saved/opened times.
  const host = hostOf(tab.url);
  const meta = [];
  if (host) meta.push(`<span class="tab-card-host">${escapeHtml(host)}</span>`);
  meta.push(`<span>Saved ${relativeTime(tab.addedAt)}</span>`);
  // A followed tab's last open and last follow are the same moment, so show the
  // more informative of the two rather than both.
  if (tab.syncedAt) {
    meta.push(`<span class="tab-card-followed">Followed ${relativeTime(tab.syncedAt)}</span>`);
  } else if (tab.lastOpenedAt) {
    meta.push(`<span>Opened ${relativeTime(tab.lastOpenedAt)}</span>`);
  }
  // A collection's tab says where you left off: from the followed title, how
  // far you scrolled, or your note (lib/collections decides which).
  const collection = group.deadline == null;
  const leftOff = collection ? leftOffAt(tab) : null;
  const leftOffHtml = leftOff
    ? `<span class="tab-leftoff mono" data-source="${leftOff.source}" title="Left off at ${escapeHtml(leftOff.text)} — ${LEFT_OFF_SOURCE[leftOff.source]}">${escapeHtml(leftOff.text)}</span>`
    : "";
  const noteBadge = (tab.note ?? "").trim()
    ? `<span class="tab-card-note" title="Has a note"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg></span>`
    : "";
  if (style === "minimal") {
    // Minimal: title only (least height); full metadata lives in the tooltip.
    body.innerHTML = `<div class="tab-card-title">${escapeHtml(tab.title)}</div>`;
    const metaPlain = [host, `Saved ${relativeTime(tab.addedAt)}`,
      tab.syncedAt ? `Followed ${relativeTime(tab.syncedAt)}`
        : tab.lastOpenedAt ? `Opened ${relativeTime(tab.lastOpenedAt)}` : ""].filter(Boolean).join(" · ");
    card.title = `${tab.title}\n${metaPlain}`;
  } else if (style === "timetable") {
    // The timetable has its own Saved column, so the meta line is just where
    // the tab lives and, if you left one, the first line of its note.
    const noteLine = (tab.note ?? "").trim().split("\n")[0];
    body.innerHTML = `
      <div class="tab-card-title">${escapeHtml(tab.title)}</div>
      <div class="tab-card-meta">
        ${leftOffHtml}
        <span class="tab-card-host">${escapeHtml(host)}</span>
        ${noteLine && leftOff?.source !== "note" ? `<span class="tab-card-noteline">“${escapeHtml(noteLine)}”</span>` : ""}
      </div>
    `;
  } else {
    body.innerHTML = `
      <div class="tab-card-title">${escapeHtml(tab.title)}</div>
      <div class="tab-card-meta">
        ${leftOffHtml}
        ${meta.join('<span class="tab-card-meta-dot">·</span>')}
        ${noteBadge}
      </div>
    `;
  }

  // Right-side actions: a quick "open in a new tab" shortcut, plus a drag
  // handle when reordering is available.
  const actions = document.createElement("div");
  actions.className = "tab-card-actions";

  const open = document.createElement("button");
  open.className = "tab-card-open";
  open.title = "Open in a new tab";
  open.setAttribute("aria-label", "Open in a new tab");
  open.draggable = false;
  open.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"/></svg>`;
  open.addEventListener("click", (e) => { e.stopPropagation(); openTab(group, tab); });
  actions.appendChild(open);

  if (draggable) {
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "tab-card-grip";
    grip.title = "Drag, or use ↑/↓ to reorder";
    grip.setAttribute("aria-label", "Reorder tab — use arrow up or down");
    grip.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/></svg>`;
    grip.addEventListener("click", (e) => e.stopPropagation());
    grip.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") { e.preventDefault(); moveTabKeyboard(group, tab, -1); }
      else if (e.key === "ArrowDown") { e.preventDefault(); moveTabKeyboard(group, tab, 1); }
    });
    actions.appendChild(grip);
    // After a keyboard move re-renders the list, return focus to this grip.
    if (focusGripTabId === tab.id) {
      focusGripTabId = null;
      requestAnimationFrame(() => grip.focus());
    }
  }

  if (style === "timetable") {
    const no = document.createElement("span");
    no.className = "tab-no mono";
    no.textContent = String(index + 1).padStart(2, "0");
    const saved = document.createElement("span");
    saved.className = "tab-saved mono";
    const status = document.createElement("span");
    if (collection) {
      // A collection has no order to work through: when you last went, and
      // whether you are reading it, finished it, or have let it go idle.
      saved.textContent = tab.lastOpenedAt ? relativeTime(tab.lastOpenedAt) : "never";
      const st = collectionStatus(tab, !!group.followNavigation);
      status.className = `tab-status is-${st.kind}`;
      status.textContent = st.label;
    } else {
      saved.textContent = relativeTime(tab.addedAt);
      const next = nextUndoneTab(group);
      const word = tab.done ? "Done" : next && next.id === tab.id ? "Next" : "Queued";
      status.className = `tab-status is-${word.toLowerCase()}`;
      status.textContent = word;
    }
    card.append(no, check, visual, body, saved, status, actions);
    return card;
  }
  card.append(check, visual, body, actions);
  return card;
}

/**
 * The Rediscover shelf: up to three tabs from a bookmark collection that you
 * have not opened (or, never opened, saved) in 30+ days. Only for a bookmark
 * collection, in list view, while not filtering. A tab you open leaves the
 * shelf on the next render, because it is no longer stale; once all of them
 * have, the shelf draws again.
 * @param {import("../lib/models.js").TabGroup} group The open group.
 * @returns {void}
 */
function renderRediscover(group) {
  const shelf = document.getElementById("m-rediscover");
  if (group.deadline != null || group.followNavigation || isBoard() || tabQuery) {
    shelf.hidden = true;
    return;
  }
  const stale = new Set(rediscoverPicks(group, Date.now(), Infinity).map((t) => t.id));
  rediscover.ids = rediscover.ids.filter((id) => stale.has(id));
  // A new group, or a shelf you have emptied by opening everything on it.
  if (rediscover.groupId !== group.id || !rediscover.ids.length) {
    rediscover = { groupId: group.id, ids: rediscoverPicks(group).map((t) => t.id) };
  }
  const picks = rediscover.ids.map((id) => group.tabs.find((t) => t.id === id));
  shelf.hidden = picks.length === 0;
  if (!picks.length) return;

  const head = document.createElement("div");
  head.className = "rd-head";
  const label = document.createElement("span");
  label.className = "rd-label";
  label.textContent = "Rediscover · not opened in 30+ days";
  const shuffle = document.createElement("button");
  shuffle.type = "button";
  shuffle.className = "rd-shuffle";
  shuffle.textContent = "Shuffle";
  shuffle.addEventListener("click", async () => {
    const fresh = await loadGroup();
    if (!fresh) return;
    rediscover = { groupId: fresh.id, ids: rediscoverPicks(fresh).map((t) => t.id) };
    renderRediscover(fresh);
  });
  head.append(label, shuffle);

  const cards = document.createElement("div");
  cards.className = "rd-cards";
  for (const tab of picks) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "rd-card";
    card.dataset.tabId = tab.id;
    card.title = `Open "${tab.title}"`;
    const top = document.createElement("span");
    top.className = "rd-top";
    const host = document.createElement("span");
    host.className = "rd-host mono";
    host.textContent = hostOf(tab.url);
    top.append(tabCardFavicon(tab), host);
    const title = document.createElement("span");
    title.className = "rd-title";
    title.textContent = tab.title;
    const when = document.createElement("span");
    when.className = "rd-when";
    when.textContent = rediscoverLine(tab);
    card.append(top, title, when);
    card.addEventListener("click", async () => {
      const fresh = await loadGroup();
      const target = fresh?.tabs.find((t) => t.id === tab.id);
      if (!target) return;
      await openTab(fresh, target);
      await selectTab(target.id);
    });
    cards.appendChild(card);
  }
  shelf.replaceChildren(head, cards);
}

/**
 * Build a small favicon element for compact/minimal cards, with a globe
 * fallback when the tab has no favicon (or it fails to load).
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {HTMLElement} An <img> or fallback <span>.
 */
function tabCardFavicon(tab) {
  const globe = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>`;
  const fallback = () => {
    const span = document.createElement("span");
    span.className = "tab-card-fav tab-card-fav-fallback";
    span.innerHTML = globe;
    return span;
  };
  if (!tab.favIconUrl) return fallback();
  const img = document.createElement("img");
  img.className = "tab-card-fav";
  img.alt = "";
  img.src = tab.favIconUrl;
  img.addEventListener("error", () => img.replaceWith(fallback()));
  return img;
}

/**
 * Render a collapsible "In progress" / "Done" section wrapping a set of tab
 * cards. The collapsed state is remembered across sessions in localStorage.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {string} key Stable section key ("inprogress" | "done").
 * @param {string} label Section heading text.
 * @param {import("../lib/models.js").SavedTab[]} tabs The section's tabs.
 * @param {boolean} draggable Whether the section's cards can be reordered.
 * @param {boolean} [withHead] Lead with the timetable's column heads — once per
 *   list, over the first section that has rows.
 * @returns {HTMLElement} The section element.
 */
function renderTabSection(group, key, label, tabs, draggable, withHead = false) {
  const section = document.createElement("section");
  section.className = "tab-section";
  // Done starts folded: it's a record, not a workspace. Giving it a permanent
  // half of the page (a kanban column) would spend the width the in-progress
  // list just gained on the content you read least.
  const stored = localStorage.getItem(`tabbit-tabsec-${key}`);
  const collapsed = stored === null ? key === "done" : stored === "1";
  if (collapsed) section.classList.add("is-collapsed");

  const head = document.createElement("button");
  head.type = "button";
  head.className = "tab-section-head";
  head.innerHTML =
    `<svg class="tab-section-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>` +
    `<span class="tab-section-label">${label}</span>` +
    `<span class="tab-section-count mono">${tabs.length}</span>`;
  head.addEventListener("click", () => {
    const nowCollapsed = !section.classList.contains("is-collapsed");
    section.classList.toggle("is-collapsed", nowCollapsed);
    localStorage.setItem(`tabbit-tabsec-${key}`, nowCollapsed ? "1" : "0");
  });

  // Dropping a card on a section header moves it between states — the one
  // kanban gesture worth having, without paying for a kanban column.
  wireSectionDrop(head, group, key === "done");

  const body = document.createElement("div");
  body.className = "tab-section-body";
  if (settings.modalTabStyle === "timetable" && withHead && tabs.length) {
    const head = document.createElement("div");
    head.className = "tt-head";
    const when = group.deadline == null ? "Last visit" : "Saved";
    head.innerHTML = `<span>No.</span><span>Tab</span><span>${when}</span><span>Status</span>`;
    body.appendChild(head);
  }
  tabs.forEach((tab, i) => body.appendChild(renderTabCard(group, tab, draggable, i)));

  section.append(head, body);
  return section;
}

/**
 * Let a section header accept a dragged tab card, marking it done (or not).
 * @param {HTMLElement} head The section header element.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {boolean} done The state a tab dropped here should take.
 * @returns {void}
 */
function wireSectionDrop(head, group, done) {
  head.addEventListener("dragover", (e) => {
    if (dragTabId === null) return;
    const tab = group.tabs.find((t) => t.id === dragTabId);
    if (!tab || tab.done === done) return;   // already in this state
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    head.classList.add("is-drop-target");
  });
  head.addEventListener("dragleave", () => head.classList.remove("is-drop-target"));
  head.addEventListener("drop", async (e) => {
    e.preventDefault();
    head.classList.remove("is-drop-target");
    const tab = group.tabs.find((t) => t.id === dragTabId);
    if (!tab || tab.done === done) return;
    await setTabDone(group, tab, done);
  });
}

/**
 * Make a card draggable. Every card is a drag *source*, even done ones, so a
 * tab can always be dragged onto a section header to change its state — only
 * reordering is restricted to the in-progress list in manual order.
 * @param {HTMLElement} card The card element.
 * @param {import("../lib/models.js").SavedTab} tab The card's tab.
 * @returns {void}
 */
function wireDragSource(card, tab) {
  card.draggable = true;

  card.addEventListener("dragstart", (e) => {
    dragTabId = tab.id;
    card.classList.add("dragging");
    showTrashZone();
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", tab.id); } catch { /* ignore */ }
  });

  card.addEventListener("dragend", () => {
    dragTabId = null;
    hideTrashZone();
    document.querySelectorAll(".tab-card").forEach((c) =>
      c.classList.remove("dragging", "drop-before", "drop-after")
    );
    document.querySelectorAll(".tab-section-head").forEach((h) =>
      h.classList.remove("is-drop-target")
    );
  });
}

/**
 * Wire the trash zone that appears while a tab card is dragged: dropping the
 * card on it removes the tab from the group (undoable, like the Remove button).
 * @returns {void}
 */
function wireTrashZone() {
  const zone = document.getElementById("m-trash");
  zone.addEventListener("dragover", (e) => {
    if (dragTabId === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    zone.classList.add("is-drop-target");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("is-drop-target"));
  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    const tabId = dragTabId;
    hideTrashZone();
    if (tabId === null) return;
    const group = await loadGroup();
    const tab = group?.tabs.find((t) => t.id === tabId);
    if (tab) await removeTabFromGroup(group, tab);
  });
}

/**
 * Reveal the trash zone at the start of a tab-card drag.
 * @returns {void}
 */
function showTrashZone() {
  document.getElementById("m-trash").hidden = false;
}

/**
 * Hide the trash zone once a drag ends (dropped anywhere or cancelled).
 * @returns {void}
 */
function hideTrashZone() {
  const zone = document.getElementById("m-trash");
  zone.hidden = true;
  zone.classList.remove("is-drop-target");
}

/**
 * Delete / Backspace removes the selected tab, unless the key belongs to
 * something else: a text field, an open palette or add-links dialog, or the
 * board (which has no selection of its own).
 * @param {KeyboardEvent} e The keydown event.
 * @returns {boolean} Whether a tab removal was started.
 */
function removeSelectedTabByKey(e) {
  if (!selectedTabId || isBoard() || e.repeat) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target;
  if (t instanceof HTMLElement &&
      (t.isContentEditable || t.closest("input, textarea, select"))) return false;
  if (isAddLinksOpen() || !document.getElementById("m-palette").hidden) return false;
  const tabId = selectedTabId;
  loadGroup().then((group) => {
    const tab = group?.tabs.find((x) => x.id === tabId);
    if (tab) removeTabFromGroup(group, tab);
  });
  return true;
}

/**
 * Let a card accept another card dropped on it, to reorder.
 * @param {HTMLElement} card The card element.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The card's tab.
 * @returns {void}
 */
function wireReorderTarget(card, group, tab) {
  card.addEventListener("dragover", (e) => {
    if (dragTabId === null || dragTabId === tab.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = card.getBoundingClientRect();
    const after = e.clientY - rect.top > rect.height / 2;
    card.classList.toggle("drop-after", after);
    card.classList.toggle("drop-before", !after);
  });

  card.addEventListener("dragleave", () => {
    card.classList.remove("drop-before", "drop-after");
  });

  card.addEventListener("drop", (e) => {
    e.preventDefault();
    if (dragTabId === null || dragTabId === tab.id) return;
    const after = card.classList.contains("drop-after");
    dropReorder(group, dragTabId, tab.id, after);
  });
}

/**
 * Move the dragged tab next to the drop-target tab, then persist and repaint.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {string} fromId The dragged tab id.
 * @param {string} toId The drop-target tab id.
 * @param {boolean} after Insert after the target (else before).
 * @returns {Promise<void>}
 */
async function dropReorder(group, fromId, toId, after) {
  const from = group.tabs.findIndex((t) => t.id === fromId);
  if (from === -1) return;
  const [moved] = group.tabs.splice(from, 1);
  const target = group.tabs.findIndex((t) => t.id === toId);
  if (target === -1) { group.tabs.splice(from, 0, moved); return; }
  group.tabs.splice(after ? target + 1 : target, 0, moved);
  await upsertGroup(group);
  await render();
}

/**
 * Keyboard reorder: move a tab one slot up/down among its in-progress siblings
 * (the same set drag-and-drop operates on), keeping focus on its grip.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to move.
 * @param {number} dir -1 to move up, +1 to move down.
 * @returns {void}
 */
function moveTabKeyboard(group, tab, dir) {
  const order = group.tabs.filter((t) => !t.done);
  const idx = order.findIndex((t) => t.id === tab.id);
  const targetIdx = idx + dir;
  if (idx === -1 || targetIdx < 0 || targetIdx >= order.length) return;
  focusGripTabId = tab.id;
  dropReorder(group, tab.id, order[targetIdx].id, dir > 0);
}

/**
 * Open the detail drawer for a tab. Selection is now an explicit act rather
 * than a hover side-effect: the drawer covers part of the list, so it appears
 * only when asked for and leaves on Escape.
 * @param {string} tabId The tab id to open.
 * @returns {Promise<void>}
 */
async function selectTab(tabId) {
  selectedTabId = tabId;
  const group = await loadGroup();
  if (!group) return;

  document.querySelectorAll(".tab-card").forEach((el) => {
    el.classList.toggle("is-selected", el.dataset.tabId === tabId);
  });
  const pinned = drawerPinned && pinFits();
  document.getElementById("m-drawer").hidden = false;
  document.getElementById("m-scrim").hidden = pinned;
  renderDetailPane(group);
  // Only steal focus when the panel is an overlay; a pinned panel is furniture
  // and shouldn't yank focus out of the list every time you click a card.
  if (!pinned) document.getElementById("m-drawer-close").focus();
}

/**
 * Drop the selection. Pinned, the panel stays put and shows its empty state;
 * unpinned, it goes away entirely.
 * @returns {void}
 */
function closeDrawer() {
  flushNoteSave();
  selectedTabId = null;
  const pinned = drawerPinned && pinFits();
  document.getElementById("m-drawer").hidden = !pinned;
  document.getElementById("m-scrim").hidden = true;
  document.getElementById("m-detail-empty").hidden = !pinned;
  document.getElementById("m-detail-content").innerHTML = "";
  document.querySelectorAll(".tab-card.is-selected")
    .forEach((el) => el.classList.remove("is-selected"));
  // Pinned and empty, the header has no tab to describe; "next" still works,
  // as a way into the list from the keyboard-less side of the screen.
  document.getElementById("m-drawer-title").textContent = "Tab";
  document.getElementById("m-drawer-prev").disabled = true;
  document.getElementById("m-drawer-next").disabled = visibleTabOrder().length === 0;
}

/**
 * Narrowest window where a pinned 400px panel still leaves the list usable.
 * Below this, pinning would squeeze the tab list to a single cramped column,
 * so the panel falls back to overlaying regardless of the saved preference.
 */
const PIN_MIN_WIDTH = 900;

/** Whether the pinned layout fits the current window. */
function pinFits() {
  return window.innerWidth >= PIN_MIN_WIDTH;
}

/**
 * Pin the detail panel open as a column, or let it go back to overlaying. The
 * preference is remembered even when the window is too narrow to honour it.
 * @param {boolean} [pin] Force a state; omit to toggle.
 * @returns {void}
 */
function setDrawerPinned(pin) {
  drawerPinned = pin ?? !drawerPinned;
  localStorage.setItem("tabbit-drawer-pinned", drawerPinned ? "1" : "0");
  applyDrawerMode();
}

/**
 * Apply the effective drawer mode: the saved preference, downgraded to an
 * overlay when the window can't afford a column.
 * @returns {void}
 */
function applyDrawerMode() {
  // The board has no selected tab and no per-tab detail to show, so the panel
  // steps aside rather than sitting there as a 400px "select a tab" the board
  // can never satisfy. The pin preference is kept for the group views.
  const pinned = drawerPinned && pinFits() && !isBoard();
  const drawer = document.getElementById("m-drawer");
  const pinBtn = document.getElementById("m-drawer-pin");

  drawer.classList.toggle("is-pinned", pinned);
  pinBtn.setAttribute("aria-pressed", String(drawerPinned));
  pinBtn.classList.toggle("is-active", drawerPinned && !pinned);
  pinBtn.title = !pinFits()
    ? "Pinning needs a wider window"
    : drawerPinned ? "Unpin — let the panel overlay again" : "Keep this panel open";

  if (isBoard()) {
    drawer.hidden = true;
    document.getElementById("m-scrim").hidden = true;
    document.getElementById("m-detail-empty").hidden = true;
    return;
  }

  if (pinned) {
    drawer.hidden = false;
    document.getElementById("m-scrim").hidden = true;
    document.getElementById("m-detail-empty").hidden = !!selectedTabId;
  } else if (!selectedTabId) {
    drawer.hidden = true;
    document.getElementById("m-scrim").hidden = true;
    document.getElementById("m-detail-empty").hidden = true;
  }
}

/**
 * The tab the drawer is showing, if any.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {import("../lib/models.js").SavedTab|null}
 */
function displayedTab(group) {
  return selectedTabId ? group.tabs.find((t) => t.id === selectedTabId) ?? null : null;
}

/**
 * Return the tabs in the order the middle column should render them, applying
 * the current sort. Manual order = storage order.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {import("../lib/models.js").SavedTab[]}
 */
function sortedTabs(group) {
  const tabs = [...group.tabs];
  switch (sortMode) {
    case "added-desc": return tabs.sort((a, b) => b.addedAt - a.addedAt);
    case "added-asc":  return tabs.sort((a, b) => a.addedAt - b.addedAt);
    case "title":      return tabs.sort((a, b) => a.title.localeCompare(b.title));
    case "host":       return tabs.sort((a, b) => hostOf(a.url).localeCompare(hostOf(b.url)));
    // Never opened counts as the longest unvisited.
    case "visited-desc": return tabs.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
    case "visited-asc":  return tabs.sort((a, b) => (a.lastOpenedAt ?? 0) - (b.lastOpenedAt ?? 0));
    default:           return tabs;
  }
}

/**
 * Test whether a tab matches the current text filter (title, host, or URL).
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {boolean} True when the filter is empty or the tab matches.
 */
function matchesQuery(tab) {
  if (!tabQuery) return true;
  return (
    tab.title.toLowerCase().includes(tabQuery) ||
    tab.url.toLowerCase().includes(tabQuery) ||
    hostOf(tab.url).toLowerCase().includes(tabQuery)
  );
}

/**
 * Show a banner when the group contains tabs with duplicate URLs, offering a
 * one-click merge that keeps the first occurrence of each URL.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderDupeBanner(group) {
  const banner = document.getElementById("m-dupes");
  const seen = new Set();
  let dupes = 0;
  for (const t of group.tabs) {
    const key = normalizeUrl(t.url);
    if (seen.has(key)) dupes++;
    else seen.add(key);
  }
  if (dupes === 0) {
    banner.hidden = true;
    banner.innerHTML = "";
    return;
  }
  banner.hidden = false;
  banner.innerHTML =
    `<span class="dupe-text"><strong>${dupes}</strong> duplicate ${dupes === 1 ? "tab" : "tabs"}</span>`;
  const btn = document.createElement("button");
  btn.textContent = "Merge";
  btn.title = "Remove duplicate URLs, keeping the first of each";
  btn.addEventListener("click", () => mergeDuplicates(group));
  banner.appendChild(btn);
}

/**
 * Remove duplicate-URL tabs from the group, keeping the first occurrence of
 * each. A kept tab inherits a note from a dropped duplicate if it had none, so
 * merging never silently discards a note.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {Promise<void>}
 */
async function mergeDuplicates(group) {
  const before = group.tabs.slice();
  const seen = new Map();
  const kept = [];
  const droppedKeys = [];
  for (const tab of group.tabs) {
    const key = normalizeUrl(tab.url);
    if (seen.has(key)) {
      const keep = seen.get(key);
      if (!(keep.note ?? "").trim() && (tab.note ?? "").trim()) keep.note = tab.note;
      if (!keep.done && tab.done) keep.done = true;
      if (tab.previewKey && tab.previewKey !== keep.previewKey) droppedKeys.push(tab.previewKey);
    } else {
      seen.set(key, tab);
      kept.push(tab);
    }
  }
  const removed = before.length - kept.length;
  group.tabs = kept;
  await upsertGroup(group);
  await render();
  showToast(`Merged ${removed} duplicate${removed === 1 ? "" : "s"}`, {
    actionLabel: "Undo",
    onAction: async () => {
      const g = await loadGroup();
      if (!g) return;
      g.tabs = before;
      await upsertGroup(g);
      await render();
    },
    onExpire: () => { if (droppedKeys.length) unpinPreviews(droppedKeys); },
  });
}

/**
 * Normalize a URL for duplicate comparison: drop the hash and a trailing
 * slash, lowercase the host. Falls back to the raw string when unparseable.
 * @param {string} url The URL.
 * @returns {string} A comparison key.
 */
function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    let s = u.href.toLowerCase();
    if (s.endsWith("/")) s = s.slice(0, -1);
    return s;
  } catch {
    return url.toLowerCase();
  }
}

// ============================================================
// Right column — selected-tab detail pane
// ============================================================

/**
 * Render the right-column detail pane for the currently selected tab. Shows
 * placeholder when nothing is selected.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @returns {void}
 */
function renderDetailPane(group) {
  const content = document.getElementById("m-detail-content");
  const tab = displayedTab(group);

  // Whatever note was mid-edit belongs to the tab being left, so it is written
  // before the pane is rebuilt for the next one.
  flushNoteSave();

  if (!tab) {
    closeDrawer();
    return;
  }
  document.getElementById("m-detail-empty").hidden = true;
  content.innerHTML = "";
  renderDrawerHead(group);

  // Preview. Without a real screenshot it shrinks to a short tinted strip:
  // a 16:10 placeholder was half the panel spent on nothing.
  const preview = document.createElement("div");
  preview.className = "detail-preview is-placeholder";
  loadThumb(preview, tab).then((kind) => {
    preview.classList.toggle("is-placeholder", kind !== "thumb");
  });
  content.appendChild(preview);

  // Identity: the site as a byline, then the title with its done toggle, then
  // the link. Done is the card's primary action, so the panel offers it too.
  const identity = document.createElement("div");
  identity.className = "detail-identity";

  const byline = document.createElement("div");
  byline.className = "detail-byline";
  const host = document.createElement("span");
  host.textContent = hostOf(tab.url) || "Saved link";
  byline.append(tabCardFavicon(tab), host);

  const titleRow = document.createElement("div");
  titleRow.className = "detail-title-row";
  const check = document.createElement("input");
  check.type = "checkbox";
  check.className = "check";
  check.checked = !!tab.done;
  check.title = tab.done ? "Mark not done" : "Mark done";
  check.setAttribute("aria-label", check.title);
  check.addEventListener("change", () => setTabDone(group, tab, check.checked));

  const title = document.createElement("h2");
  title.className = "detail-title" + (tab.done ? " is-done" : "");
  // Cap at 100 chars so a very long title doesn't dominate the pane; the full
  // title stays in the tooltip.
  title.textContent = tab.title.length > 100 ? `${tab.title.slice(0, 100)}…` : tab.title;
  title.title = tab.title;
  titleRow.append(check, title);

  const url = document.createElement("a");
  url.className = "detail-url";
  url.href = safeHref(tab.url);
  url.target = "_blank";
  url.rel = "noopener";
  // Show at most 100 chars so very long links don't dominate the pane; the full
  // URL stays in the href and the tooltip.
  url.textContent = tab.url.length > 100 ? `${tab.url.slice(0, 100)}…` : tab.url;
  url.title = tab.url;

  identity.append(byline, titleRow, url);
  content.appendChild(identity);

  // When following has moved this link, say so and offer the way back.
  if (tab.originalUrl) content.appendChild(renderFollowedNotice(group, tab));

  // Note: the reason to open this panel at all, so it gets real room and saves
  // as you type rather than only when focus happens to leave it.
  const noteSection = document.createElement("div");
  noteSection.className = "detail-section";
  const noteLabel = document.createElement("label");
  noteLabel.className = "detail-note-label";
  noteLabel.htmlFor = "m-note";
  noteLabel.innerHTML = `<span>Note</span><span id="m-note-status"></span>`;

  const note = document.createElement("textarea");
  note.id = "m-note";
  note.className = "detail-note";
  note.placeholder = "What's this tab for? What's left to do?";
  note.value = tab.note ?? "";
  note.addEventListener("input", () => {
    autoresize(note);
    scheduleNoteSave(group, tab, note.value);
  });
  note.addEventListener("blur", flushNoteSave);
  noteSection.append(noteLabel, note);
  content.appendChild(noteSection);
  // Resize once after insertion so scrollHeight measures correctly.
  requestAnimationFrame(() => autoresize(note));

  // Meta: one quiet line. Times read as words, so they stay in the UI face.
  const meta = document.createElement("p");
  meta.className = "detail-meta";
  meta.textContent = [
    `Saved ${relativeTime(tab.addedAt)}`,
    tab.lastOpenedAt ? `Opened ${relativeTime(tab.lastOpenedAt)}` : "Never opened",
  ].join(" · ");
  content.appendChild(meta);

  // Actions row — a full-width primary "Open tab" plus a labelled remove.
  const actions = document.createElement("div");
  actions.className = "detail-actions";

  const open = document.createElement("button");
  open.className = "btn-detail primary";
  open.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"/></svg><span>Open tab</span>`;
  open.addEventListener("click", () => openTab(group, tab));

  const remove = document.createElement("button");
  remove.className = "btn-detail danger";
  remove.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg><span>Remove</span>`;
  remove.title = "Remove from group";
  remove.addEventListener("click", () => removeTabFromGroup(group, tab));

  actions.append(open, remove);
  content.appendChild(actions);
}

/**
 * Fill the drawer's header: which group this tab belongs to, where it sits in
 * the list, and whether there is a tab either side to step to.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @returns {void}
 */
function renderDrawerHead(group) {
  const order = visibleTabOrder();
  const i = order.indexOf(selectedTabId);
  const head = document.getElementById("m-drawer-title");
  head.innerHTML = "";
  const dot = document.createElement("span");
  dot.className = "drawer-dot";
  dot.style.background = GROUP_COLOR_HEX[group.color] ?? "";
  const name = document.createElement("span");
  name.className = "drawer-group";
  name.textContent = group.name;
  head.append(dot, name);
  if (i !== -1 && order.length > 1) {
    const pos = document.createElement("span");
    pos.className = "drawer-pos mono";
    pos.textContent = `${i + 1} / ${order.length}`;
    head.appendChild(pos);
  }
  document.getElementById("m-drawer-prev").disabled = i <= 0;
  document.getElementById("m-drawer-next").disabled = i === -1 || i >= order.length - 1;
}

/**
 * The tab ids in the order the list currently shows them. Cards in a folded
 * section are skipped — stepping into a tab you can't see is disorienting —
 * except the selected one, so the position stays meaningful.
 * @returns {string[]}
 */
function visibleTabOrder() {
  return [...document.querySelectorAll("#m-tabs .tab-card")]
    .filter((c) => c.offsetParent !== null || c.dataset.tabId === selectedTabId)
    .map((c) => c.dataset.tabId);
}

/**
 * Move the selection to the previous or next tab in the list.
 * @param {number} delta -1 for previous, 1 for next.
 * @returns {Promise<void>}
 */
async function stepSelection(delta) {
  const order = visibleTabOrder();
  if (!order.length) return;
  const i = order.indexOf(selectedTabId);
  const next = order[i === -1 ? 0 : Math.max(0, Math.min(order.length - 1, i + delta))];
  if (!next || next === selectedTabId) return;
  await selectTab(next);
  document.querySelector(`#m-tabs .tab-card[data-tab-id="${CSS.escape(next)}"]`)
    ?.scrollIntoView({ block: "nearest" });
}

/** A note edit waiting out its debounce, or null. */
let pendingNoteSave = null;

/**
 * Save a note shortly after typing pauses. Writes through updateGroup so the
 * note lands on the stored tab even if something else changed the group.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab being annotated.
 * @param {string} value The note text.
 * @returns {void}
 */
function scheduleNoteSave(group, tab, value) {
  if (pendingNoteSave) clearTimeout(pendingNoteSave.timer);
  const run = async () => {
    pendingNoteSave = null;
    if (value === (tab.note ?? "")) return;
    tab.note = value;
    await updateGroup(group.id, (g) => {
      const stored = g.tabs.find((t) => t.id === tab.id);
      if (!stored) return false;
      stored.note = value;
    });
    setNoteStatus("Saved");
  };
  pendingNoteSave = { run, timer: setTimeout(run, 600) };
  setNoteStatus("Editing…", { sticky: true });
}

/**
 * Write a debounced note now, if one is waiting.
 * @returns {void}
 */
function flushNoteSave() {
  if (!pendingNoteSave) return;
  clearTimeout(pendingNoteSave.timer);
  pendingNoteSave.run();
}

/**
 * Build the "this link moved" notice for a tab that follow-navigation has
 * rewritten: where it started, when it moved, and the way back.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The followed tab.
 * @returns {HTMLElement} The notice element.
 */
function renderFollowedNotice(group, tab) {
  const box = document.createElement("div");
  box.className = "detail-followed";

  const lead = tab.syncedAt
    ? `Followed ${relativeTime(tab.syncedAt)} · originally`
    : "Originally";
  const original = tab.originalUrl.length > 80
    ? `${tab.originalUrl.slice(0, 80)}…`
    : tab.originalUrl;

  const text = document.createElement("div");
  text.className = "detail-followed-text";
  text.innerHTML = `
    <span>${escapeHtml(lead)}</span>
    <span class="detail-followed-url" title="${escapeHtml(tab.originalUrl)}">${escapeHtml(original)}</span>
  `;

  const revert = document.createElement("button");
  revert.className = "detail-followed-revert";
  revert.textContent = "Revert";
  revert.title = "Put the original link back";
  revert.addEventListener("click", () => revertFollow(group, tab));

  box.append(text, revert);
  return box;
}

/**
 * Put a followed tab back to the link it was originally saved with. The page it
 * had moved to is only a click away again, so this offers an undo rather than a
 * confirm.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The followed tab.
 * @returns {Promise<void>}
 */
async function revertFollow(group, tab) {
  if (!tab.originalUrl) return;
  // Snapshot where following had got to, so Undo can put it back verbatim.
  const followed = {
    url: tab.url,
    title: tab.title,
    previewKey: tab.previewKey,
    syncedAt: tab.syncedAt,
    originalUrl: tab.originalUrl,
    originalTitle: tab.originalTitle,
    scrollY: tab.scrollY,
    scrollPct: tab.scrollPct,
  };

  tab.url = tab.originalUrl;
  tab.title = tab.originalTitle ?? tab.title;
  tab.previewKey = previewKeyForUrl(tab.url);
  tab.originalUrl = null;
  tab.originalTitle = null;
  tab.syncedAt = null;
  // How far down the followed page you were says nothing about the original.
  tab.scrollY = 0;
  tab.scrollPct = null;

  await pinPreviews([tab.previewKey]);
  await unpinPreviews([followed.previewKey]);
  await upsertGroup(group);
  await render();

  showToast("Reverted to the original link", {
    actionLabel: "Undo",
    onAction: async () => {
      const fresh = await loadGroup();
      const target = fresh?.tabs.find((t) => t.id === tab.id);
      if (!target) return;
      Object.assign(target, followed);
      await pinPreviews([followed.previewKey]);
      await upsertGroup(fresh);
      await render();
    },
  });
}

/**
 * Resize a textarea to fit its content.
 * @param {HTMLTextAreaElement} el The textarea.
 * @returns {void}
 */
function autoresize(el) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/** Timer that clears the note status, so a newer status isn't cut short. */
let noteStatusTimer = null;

/**
 * Show a status word next to the note label. It fades after a moment unless
 * it is sticky (a save still pending).
 * @param {string} text The text to show.
 * @param {{sticky?: boolean}} [opts]
 * @returns {void}
 */
function setNoteStatus(text, { sticky = false } = {}) {
  const status = document.getElementById("m-note-status");
  if (!status) return;
  clearTimeout(noteStatusTimer);
  status.textContent = text;
  if (!sticky) noteStatusTimer = setTimeout(() => { status.textContent = ""; }, 1400);
}

// ============================================================
// Left column — sub-cards
// ============================================================

/**
 * Render the reminder-schedule mini-timeline. Uses the saved (not the unsaved
 * edit-form) values so the timeline reflects what's actually scheduled.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderScheduleCard(group) {
  const host = document.getElementById("m-schedule");
  host.innerHTML = "";

  if (!group.deadline) {
    host.innerHTML = `<div class="schedule-empty">No deadline — no reminders will fire.</div>`;
    return;
  }
  if (!group.reminderCount) {
    host.innerHTML = `<div class="schedule-empty">Reminders set to 0.</div>`;
    return;
  }

  const now = Date.now();
  const times = computeReminderTimes(
    group.deadline,
    group.reminderCount,
    group.reminderMode,
    now
  );
  const span = group.deadline - now;
  if (span <= 0) {
    host.innerHTML = `<div class="schedule-empty">Deadline already passed.</div>`;
    return;
  }

  const cal = buildCalendar(now, group.deadline, times);

  const list = document.createElement("ol");
  list.className = "schedule-list";
  times.forEach((t, i) => {
    const li = document.createElement("li");
    li.className = "schedule-item";
    li.innerHTML =
      `<span class="schedule-item-n">${i + 1}</span>` +
      `<span class="schedule-item-when mono">${formatDateTime(t)}</span>` +
      `<span class="schedule-item-rel">${untilLabel(t, now)}</span>`;
    list.appendChild(li);
  });

  // Deadline row, visually distinct, anchors the bottom of the list.
  const dl = document.createElement("li");
  dl.className = "schedule-item is-deadline";
  dl.innerHTML =
    `<span class="schedule-item-n"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3v18M5 4h12l-2 4 2 4H5"/></svg></span>` +
    `<span class="schedule-item-when mono">${formatDateTime(group.deadline)}</span>` +
    `<span class="schedule-item-rel">deadline</span>`;
  list.appendChild(dl);

  const meta = document.createElement("div");
  meta.className = "schedule-meta";
  meta.innerHTML = `<span>${MODES[group.reminderMode]?.label ?? group.reminderMode}</span><span class="mono">${times.length} reminder${times.length === 1 ? "" : "s"}</span>`;

  host.append(cal, list, meta);
}

/**
 * Format an epoch timestamp as a date + time like "Jun 15, 3:24 PM".
 * @param {number} ms Epoch ms.
 * @returns {string} The formatted date-time.
 */
function formatDateTime(ms) {
  const d = new Date(ms);
  const date = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${date}, ${time}`;
}

/**
 * A short "in N…" label describing how far a future time is from now.
 * @param {number} ms The future epoch ms.
 * @param {number} now The current epoch ms.
 * @returns {string} e.g. "in 3d", "in 5h", "in 20m".
 */
function untilLabel(ms, now) {
  const mins = Math.round((ms - now) / 60000);
  if (mins < 60) return `in ${Math.max(1, mins)}m`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}

/** Day-of-week column headers for the calendar (Sun-first). */
const CAL_DOW = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * Collapse an epoch ms to a stable per-day key (local midnight), so reminders
 * and the deadline can be matched against calendar cells regardless of time.
 * @param {number} ms Epoch ms.
 * @returns {string} A `YYYY-M-D` day key.
 */
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/**
 * Build a compact month-grid calendar spanning today through the deadline,
 * dotting reminder days and highlighting the deadline. The grid starts on the
 * Sunday of this week and ends on the Saturday of the deadline's week, capped
 * at 6 weeks so distant deadlines stay readable.
 * @param {number} now Current epoch ms.
 * @param {number} deadline Deadline epoch ms.
 * @param {number[]} times Reminder fire times (epoch ms).
 * @returns {HTMLElement} The calendar element.
 */
function buildCalendar(now, deadline, times) {
  const reminderDays = new Set(times.map(dayKey));
  const todayKey = dayKey(now);
  const deadlineKey = dayKey(deadline);

  // First cell: the Sunday on/before today. Last cell: the Saturday on/after
  // the deadline, clamped to 6 weeks (42 days) total.
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  const end = new Date(deadline);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + (6 - end.getDay()));
  const dayCount = Math.min(42, Math.round((end - start) / 86400000) + 1);

  const cal = document.createElement("div");
  cal.className = "cal";

  // Month label — show a range when the grid straddles two months.
  const startLabel = start.toLocaleDateString(undefined, { month: "short", year: "numeric" });
  const endLabel = new Date(deadline).toLocaleDateString(undefined, { month: "short", year: "numeric" });
  const month = document.createElement("div");
  month.className = "cal-month";
  month.textContent = startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
  cal.appendChild(month);

  const grid = document.createElement("div");
  grid.className = "cal-grid";
  CAL_DOW.forEach((d) => {
    const h = document.createElement("div");
    h.className = "cal-dow";
    h.textContent = d;
    grid.appendChild(h);
  });

  for (let i = 0; i < dayCount; i++) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    const key = dayKey(date.getTime());
    const cell = document.createElement("div");
    cell.className = "cal-day";
    cell.textContent = String(date.getDate());

    const todayMidnight = new Date(now).setHours(0, 0, 0, 0);
    if (key === deadlineKey) {
      cell.classList.add("is-deadline");
      cell.title = `Deadline: ${date.toLocaleDateString()}`;
    } else if (date.getTime() < todayMidnight) {
      cell.classList.add("is-past");
    }
    if (key === todayKey) cell.classList.add("is-today");
    if (reminderDays.has(key)) {
      cell.classList.add("is-reminder");
      const n = times.filter((t) => dayKey(t) === key).length;
      cell.title = `${n} reminder${n === 1 ? "" : "s"} · ${date.toLocaleDateString()}`;
    }
    grid.appendChild(cell);
  }

  cal.appendChild(grid);
  return cal;
}

/**
 * Render the stats card: created date, age, done count, cache used by this
 * group's pinned previews.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {Promise<void>}
 */
async function renderStatsCard(group) {
  const host = document.getElementById("m-stats");
  const total = group.tabs.length;
  const doneCount = group.tabs.filter((t) => t.done).length;
  const withNotes = group.tabs.filter((t) => (t.note ?? "").trim().length > 0).length;
  const lastOpened = group.lastOpenedAt
    ? relativeTime(group.lastOpenedAt)
    : "—";

  // Sum cache size across this group's tabs (best-effort; preview misses count
  // as 0 bytes, just like in the detail pane).
  let groupBytes = 0;
  for (const tab of group.tabs) {
    try {
      const key = tab.previewKey ?? previewKeyForUrl(tab.url);
      const blob = await getPreview(key);
      if (blob) groupBytes += blob.size;
    } catch { /* ignore */ }
  }

  host.innerHTML = `
    <dt>Created</dt><dd>${formatDate(group.createdAt)} (${relativeTime(group.createdAt)})</dd>
    <dt>Tabs</dt><dd>${total}</dd>
    <dt>Done</dt><dd>${doneCount} / ${total}</dd>
    <dt>With notes</dt><dd>${withNotes}</dd>
    <dt>Last opened</dt><dd>${lastOpened}</dd>
    <dt>Cache</dt><dd>${formatBytes(groupBytes)}</dd>
  `;
}

/**
 * Render the controls: the ⋯ menu, the archived flap, and the sort dropdown's
 * current value.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderControlsCard(group) {
  renderPageMenu(group);
  document.getElementById("m-archived-flap").hidden = !group.archived;
  // Sort dropdown is user-controlled state; only sync if it drifted.
  const select = document.getElementById("m-sort");
  if (select.value !== sortMode) select.value = sortMode;
}

/**
 * Turn following on or off for the open group, saving at once.
 * @param {boolean} on Whether the group should follow navigation.
 * @returns {Promise<void>}
 */
async function setFollow(on) {
  // Through updateGroup: the worker may be mid-write on this group for a
  // followed page change, and a stale copy written back would undo it.
  const set = (value) => updateGroup(GROUP_ID, (g) => {
    if (!!g.followNavigation === value) return false;
    g.followNavigation = value;
  });
  const stored = await set(on);
  if (!stored) { await render(); return; }
  // Tabs already open were never linked to the group, so following starts
  // with the next one opened from here.
  showToast(on
    ? "Following navigation from the next time you open a tab from this group"
    : "No longer following navigation", {
    actionLabel: "Undo",
    onAction: async () => { await set(!on); await render(); },
  });
  await render();
}

/**
 * Toggle the pinned flag for the open group.
 * @returns {Promise<void>}
 */
async function togglePin() {
  const group = await loadGroup();
  if (!group) return;
  group.pinned = !group.pinned;
  await upsertGroup(group);
  closeAnyPopover();
  await render();
}

/**
 * Mark every tab in the group as done. Remembers each tab's pre-done index so
 * uncheck still restores it.
 * @returns {Promise<void>}
 */
async function markAllDone() {
  const group = await loadGroup();
  if (!group) return;
  group.tabs.forEach((t, i) => {
    if (!t.done) { t.done = true; t.preDoneIndex = i; }
  });
  // Order doesn't change in this bulk path — every tab is now "done", so
  // re-sorting to push done-tabs to the end would be a no-op.
  await upsertGroup(group);
  await render();
}

/**
 * Fetch a page and extract its <title>. Returns null on any network/parse
 * failure (e.g. CORS-less servers, offline) so the caller keeps its fallback.
 * @param {string} url The page URL.
 * @returns {Promise<string|null>} The trimmed title, or null.
 */
async function fetchPageTitle(url) {
  try {
    const res = await fetch(url, { credentials: "omit", redirect: "follow" });
    if (!res.ok) return null;
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const title = doc.title?.trim();
    return title || null;
  } catch {
    return null;
  }
}

// ============================================================
// Tab actions
// ============================================================

/**
 * Toggle a tab's done state. Done tabs move to the bottom; unchecking restores
 * to the remembered index (clamped to the current length).
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab being toggled.
 * @param {boolean} checked The new done state.
 * @returns {Promise<void>}
 */
async function setTabDone(group, tab, checked) {
  const idx = group.tabs.indexOf(tab);
  if (idx === -1) return;

  if (checked && !tab.done) {
    tab.done = true;
    tab.preDoneIndex = idx;
    group.tabs.splice(idx, 1);
    group.tabs.push(tab);
  } else if (!checked && tab.done) {
    tab.done = false;
    group.tabs.splice(idx, 1);
    const target = Math.min(tab.preDoneIndex ?? idx, group.tabs.length);
    group.tabs.splice(target, 0, tab);
    tab.preDoneIndex = null;
  }
  await upsertGroup(group);
  await render();
}

/**
 * Open one saved tab and record that it was opened.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to open.
 * @returns {Promise<void>}
 */
async function openTab(group, tab) {
  await openTrackedTabs(group, [tab]);
  tab.lastOpenedAt = Date.now();
  group.lastOpenedAt = Date.now();
  await upsertGroup(group);
  await render();
}

/**
 * Open the next tab you haven't finished, rather than all of them. For a group
 * you work through in order — chapters, a course, a reading queue — this is the
 * action you actually want; "Open all" is the bulk case.
 * @returns {Promise<void>}
 */
async function continueReading() {
  const group = await loadGroup();
  if (!group) return;
  // A following collection's button reads "Resume …": open the tab it names.
  const tab = group.deadline == null && group.followNavigation ? resumeTab(group) : nextUndoneTab(group);
  if (!tab) {
    showToast("Every tab in this group is done");
    return;
  }
  await openTab(group, tab);
  // Put the drawer on the tab that just opened, so its note is right there.
  await selectTab(tab.id);
}

/**
 * Open one tab from the group at random — for a collection you dip into rather
 * than work through. Never the one you opened last, unless it is the only one.
 * @returns {Promise<void>}
 */
async function openRandom() {
  const group = await loadGroup();
  if (!group) return;
  const tab = pickRandom(group);
  if (!tab) return;
  await openTab(group, tab);
  await selectTab(tab.id);
}

/**
 * Reopen every tab in the group, then close the page.
 * @returns {Promise<void>}
 */
async function openAll() {
  const group = await loadGroup();
  if (!group) return;
  const now = Date.now();
  await openTrackedTabs(group, group.tabs);
  for (const tab of group.tabs) tab.lastOpenedAt = now;
  group.lastOpenedAt = now;
  await upsertGroup(group);
  window.close();
}

/**
 * Remove a single tab from a group, unpin its preview, then re-render.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to remove.
 * @returns {Promise<void>}
 */
async function removeTabFromGroup(group, tab) {
  const index = group.tabs.indexOf(tab);
  group.tabs = group.tabs.filter((t) => t.id !== tab.id);
  await upsertGroup(group);
  if (selectedTabId === tab.id) selectedTabId = null;
  await render();
  // Defer unpinning the preview until the undo window closes, so an undo can
  // restore the tab with its thumbnail intact.
  showToast("Tab removed", {
    actionLabel: "Undo",
    onAction: async () => {
      const g = await loadGroup();
      if (!g) return;
      g.tabs.splice(Math.min(index, g.tabs.length), 0, tab);
      await upsertGroup(g);
      selectedTabId = tab.id;
      await render();
    },
    onExpire: () => { if (tab.previewKey) unpinPreviews([tab.previewKey]); },
  });
}

/**
 * Fill the ⋯ menu from the shared action list, plus the one action only this
 * page has (Mark all done) just before Delete.
 * @param {import("../lib/models.js").TabGroup} group The open group.
 * @returns {void}
 */
function renderPageMenu(group) {
  const items = groupMenuItems(group, "page");
  const divider = items.findIndex((i) => i.divider);
  items.splice(divider, 0, { id: "mark-all", label: "Mark all done", icon: ACTION_ICONS.done });
  renderMenuItems(document.getElementById("m-menu"), items, onMenuPick);
}

/**
 * Run the ⋯ menu entry that was picked, closing the menu first.
 * @param {string} id The entry's action id.
 * @returns {Promise<void>}
 */
async function onMenuPick(id) {
  closeAnyPopover();
  const group = await loadGroup();
  if (!group) return;
  if (id === "pin" || id === "unpin") { if (group.pinned !== (id === "pin")) await togglePin(); }
  else if (id === "follow" || id === "unfollow") await setFollow(id === "follow");
  else if (id === "archive") { if (!group.archived) await archiveGroup(group); }
  else if (id === "restore") { if (group.archived) await restoreGroup(group); }
  else if (id === "mark-all") await markAllDone();
  else if (id === "delete") await removeGroup();
}

/**
 * Move off a group that just left the main lists (deleted or archived) to the
 * next one, so the page isn't left showing something gone. With nowhere to go,
 * the page closes.
 * @returns {Promise<boolean>} False if the page is closing.
 */
async function moveToNextGroup() {
  const remaining = await getGroups();
  const next = remaining.find((g) => !g.archived && g.id !== GROUP_ID) ??
    remaining.find((g) => g.id !== GROUP_ID);
  if (!next) {
    window.close();
    return false;
  }
  GROUP_ID = null;          // so switchGroup doesn't treat it as a no-op
  await switchGroup(next.id);
  return true;
}

/**
 * Go back to a group an Undo just brought back.
 * @param {string} id The group's id.
 * @returns {Promise<void>}
 */
async function returnToGroup(id) {
  settings = await getSettings();
  if (isBoard()) await setDetailView("list");
  GROUP_ID = null;
  await switchGroup(id);
}

/**
 * Archive the open group and move on to the next one, with an Undo that
 * brings it back and returns to it.
 * @param {import("../lib/models.js").TabGroup} group The open group.
 * @returns {Promise<void>}
 */
async function archiveGroup(group) {
  const before = await setGroupArchived(group.id, true);
  if (!before) return;
  // An archived group still exists: with nowhere else to go, stay on it.
  const others = (await getGroups()).some((g) => g.id !== group.id);
  if (others) await moveToNextGroup();
  else await render();
  showToast(`Archived "${group.name}"`, {
    actionLabel: "Undo",
    onAction: async () => { await revertArchive(before); await returnToGroup(group.id); },
  });
}

/**
 * Restore the open (archived) group and stay on it.
 * @param {import("../lib/models.js").TabGroup} group The open group.
 * @returns {Promise<void>}
 */
async function restoreGroup(group) {
  await setGroupArchived(group.id, false);
  await render();
  showToast(`Restored "${group.name}"`);
}

/**
 * Delete the open group at once and move on to the next one. Undo puts it
 * back where it was (board place included) and returns to it; its previews
 * are let go only once the Undo has expired.
 * @returns {Promise<void>}
 */
async function removeGroup() {
  const group = await loadGroup();
  if (!group) return;
  const snap = await deleteGroupWithSnapshot(group.id);
  if (!snap) return;
  settings = await getSettings();
  if (!(await moveToNextGroup())) { await releaseDeletedGroup(snap); return; }
  showToast(`Deleted "${group.name}"`, {
    actionLabel: "Undo",
    onAction: async () => { await restoreDeletedGroup(snap); await returnToGroup(group.id); },
    onExpire: () => releaseDeletedGroup(snap),
  });
}

// ============================================================
// Helpers
// ============================================================

/**
 * Load a tab's cached thumbnail into a container, falling back to its favicon
 * and then to the site's initial on a tint of the group's colour.
 * @param {HTMLElement} container The element to fill.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {Promise<"thumb"|"favicon"|"letter">} What ended up in it.
 */
async function loadThumb(container, tab) {
  const key = tab.previewKey ?? previewKeyForUrl(tab.url);
  try {
    const blob = await getPreview(key);
    if (blob) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.src = URL.createObjectURL(blob);
      container.appendChild(img);
      return "thumb";
    }
  } catch {
    // fall through to favicon
  }
  container.classList.add("is-tinted");
  if (tab.favIconUrl) {
    const img = document.createElement("img");
    img.className = "favicon";
    img.src = tab.favIconUrl;
    img.onerror = () => img.replaceWith(thumbLetter(tab));
    container.appendChild(img);
    return "favicon";
  }
  container.appendChild(thumbLetter(tab));
  return "letter";
}

/**
 * The last-resort stand-in for a preview: the site's initial, so an empty
 * thumbnail still says which site it is instead of being a black hole.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {HTMLElement}
 */
function thumbLetter(tab) {
  const el = document.createElement("span");
  el.className = "thumb-letter";
  el.setAttribute("aria-hidden", "true");
  const source = hostOf(tab.url).replace(/^www\./, "") || tab.title || "?";
  el.textContent = source.charAt(0).toUpperCase();
  return el;
}

/**
 * Set the page favicon to a rounded square in the group's color, so the open
 * group is recognizable in the browser's tab strip.
 * @param {string} colorKey One of the GROUP_COLORS keys.
 * @returns {void}
 */
function setFavicon(colorKey) {
  const hex = GROUP_COLOR_HEX[colorKey] ?? ACCENT;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${hex}"/></svg>`;
  let link = document.querySelector("link[rel='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Convert an epoch ms (or null) to a `<input type="datetime-local">` value.
 * @param {number|null} ms Epoch ms.
 * @returns {string} The input value, or "".
 */
function toLocalDatetimeInput(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Briefly swap a button's label, then restore it.
 * @param {string} id Button element id.
 * @param {string} text Temporary label.
 * @returns {void}
 */
/** Pending restore timers per flashed button id. */
const flashTimers = new Map();

function flashButton(id, text) {
  const btn = document.getElementById(id);
  if (!btn) return;
  // Capture the true label only once: a second flash before the first restores
  // must not record the temporary text ("Saved") as the original.
  if (btn.dataset.flashOriginal === undefined) {
    btn.dataset.flashOriginal = btn.textContent;
  }
  btn.textContent = text;
  clearTimeout(flashTimers.get(id));
  flashTimers.set(id, setTimeout(() => {
    btn.textContent = btn.dataset.flashOriginal;
    delete btn.dataset.flashOriginal;
    flashTimers.delete(id);
  }, 1100));
}

// ---- Toast (transient confirmation + optional Undo) --------------------------

/** Pending timeout id for the visible toast. */
let toastTimer = null;
/** Side-effect to commit when the current toast expires without being undone. */
let toastExpire = null;

/**
 * Run and clear any pending toast side-effect (the "commit" of a soft action).
 * @returns {void}
 */
function flushToastExpire() {
  if (toastExpire) {
    const fn = toastExpire;
    toastExpire = null;
    fn();
  }
}

/**
 * Show a transient toast with an optional Undo action. Showing a new toast
 * first commits any previous pending side-effect.
 * @param {string} message The message to show.
 * @param {{actionLabel?: string, onAction?: () => void, onExpire?: () => void, duration?: number}} [opts] Options.
 * @returns {void}
 */
function showToast(message, { actionLabel, onAction, onExpire = null, duration = 6000 } = {}) {
  flushToastExpire();
  const el = document.getElementById("m-toast");
  el.innerHTML = "";
  const msg = document.createElement("span");
  msg.className = "toast-msg";
  msg.textContent = message;
  el.appendChild(msg);
  if (actionLabel && onAction) {
    const btn = document.createElement("button");
    btn.className = "toast-action";
    btn.textContent = actionLabel;
    btn.addEventListener("click", () => {
      toastExpire = null;
      clearTimeout(toastTimer);
      el.hidden = true;
      onAction();
    });
    el.appendChild(btn);
  }
  // Closing early accepts the change, exactly as letting the timer run out.
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.title = "Dismiss (Esc)";
  close.setAttribute("aria-label", "Dismiss");
  close.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
  close.addEventListener("click", dismissToast);
  el.appendChild(close);
  el.hidden = false;
  toastExpire = onExpire;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(dismissToast, duration);
}

/**
 * Hide the toast now and commit whatever it was holding back. Used by its
 * close button, Escape, and the timer.
 * @returns {boolean} True if a toast was showing.
 */
function dismissToast() {
  const el = document.getElementById("m-toast");
  if (el.hidden) return false;
  clearTimeout(toastTimer);
  el.hidden = true;
  flushToastExpire();
  return true;
}

document.addEventListener("DOMContentLoaded", init);
