/**
 * @file The popup shown when the toolbar icon is clicked. One view: a row of
 * group chips over the selected group's tabs, plus the create-group form.
 * Working through a group in depth is the detail page's job (see modal/modal.js),
 * reached from "Expand view".
 * @module popup/popup
 */

import { GROUP_COLORS, GROUP_COLOR_HEX, MODES, STORAGE_KEYS } from "../config/constants.js";
import {
  getGroups, getGroup, upsertGroup, updateGroup, getSettings, updateSettings, nextUndoneTab,
} from "../lib/storage.js";
import { createTabGroup, createSavedTab } from "../lib/models.js";
import {
  getPreview,
  previewKeyForUrl,
  pinPreviews,
  unpinPreviews,
} from "../lib/previews.js";
import { openTrackedTabs } from "../lib/tracking.js";
import { relativeTime, hostOf, escapeHtml, isSaveableUrl } from "../lib/format.js";
import { paintDeparture, paintVisit, refreshDepartures, visitStatus, compareDepartures } from "../lib/departures.js";
import { resumeTab, pickRandom } from "../lib/collections.js";
import { renderPanel } from "./panel.js";
import {
  groupMenuItems, tabMenuItems, ACTION_ICONS, setGroupArchived, revertArchive,
  deleteGroupWithSnapshot, restoreDeletedGroup, releaseDeletedGroup, autoArchiveNotice,
} from "../lib/group-actions.js";
import { openFloatingMenu } from "../lib/group-menu.js";
import { computeReminderTimes } from "../lib/reminders.js";
import { paintReminderLine } from "../lib/reminder-line.js";
import { attachDatePicker } from "../lib/date-picker.js";

/**
 * Where this page is running. The side panel loads the same page with
 * `?surface=panel`: it stays open while you browse, so it redraws whenever the
 * data changes and never closes itself.
 * @type {"popup"|"panel"}
 */
const SURFACE =
  document.body?.dataset.surface === "panel" || new URLSearchParams(location.search).get("surface") === "panel"
    ? "panel" : "popup";

/**
 * Transient create-form state, rebuilt each time the form opens.
 * @type {{color: string, mode: string, openTabs: chrome.tabs.Tab[]}}
 */
const form = {
  color: GROUP_COLORS[0].key,
  mode: MODES.consistency.key,
  openTabs: [],
};

/**
 * Breathing room left under an open popover when the popup is held open to
 * fit it, so the menu never sits flush against the window's bottom edge.
 */
const POPOVER_GUTTER = 10;

/** @type {import("../lib/models.js").Settings} Loaded once on open. */
let settings;

/** Active tag filter, or null for "all". */
let activeTagFilter = null;
/** Whether the archived section is expanded. */
let archivedExpanded = false;
/** The group whose tabs the switcher panel is showing. */
let switcherGroupId = null;

/**
 * Popup layout. "list" shows every group with all of its tabs — for scanning
 * and picking a tab when you already know what the pages are. "switcher" shows
 * one group at a time. Both render at the same width, so switching never
 * resizes the window under the cursor. Mirrors `settings.popupLayout`.
 * @type {"list"|"switcher"}
 */
let viewMode = "list";

/** Board rows unfolded to show their tabs. Cosmetic, so localStorage. */
const expandedGroups = new Set(JSON.parse(localStorage.getItem("tabbit-expanded-groups") || "[]"));
/** After a fold or unfold, this row's toggle takes focus back post-render. */
let focusRowId = null;
/** The groups on the board right now, by id, for keyboard actions. */
let boardGroups = new Map();

/**
 * Entry point: load settings, wire controls, and render.
 * @returns {Promise<void>}
 */
async function init() {
  document.body.dataset.surface = SURFACE;
  settings = await getSettings();
  form.mode = settings.defaultMode;
  // The panel has its own layouts, drawn into the list's container; the
  // popup's Board/Switcher choice must not hide that container.
  viewMode = SURFACE === "popup" && settings.popupLayout === "switcher" ? "switcher" : "list";

  wireStaticControls();
  applyViewMode();
  await renderMain();
  // A popup left open keeps counting down.
  setInterval(() => refreshDepartures(), 1000);
  if (SURFACE === "panel") watchStorage();
  await announceAutoArchived();
}

/**
 * Say which groups were archived in the background since the user last looked.
 * Waits its turn if another toast is up: that one may be holding an Undo.
 * @returns {Promise<void>}
 */
async function announceAutoArchived() {
  const notice = await autoArchiveNotice();
  noticeWaiting = !!notice && !document.getElementById("p-toast").hidden;
  if (!notice || noticeWaiting) return;
  showToast(notice.message, {
    actionLabel: "Restore",
    onAction: async () => { await notice.restore(); await rerender(); },
    onExpire: () => (leaving ? undefined : notice.seen()),
    duration: 10000,
  });
}

/** Pending redraw after a storage change, so a burst of writes paints once. */
let storageRedraw = null;

/**
 * Side panel only: redraw when groups or settings change anywhere (the group
 * page, a reminder, another window), since the panel stays open through it.
 * @returns {void}
 */
function watchStorage() {
  // A followed tab saves its scroll position every time you pause; the panel
  // shows nothing of that, so those writes shouldn't redraw it.
  const shownOf = (groups) => JSON.stringify(groups ?? null,
    (k, v) => (k === "scrollY" || k === "scrollPct" ? undefined : v));
  let lastShown = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !(STORAGE_KEYS.GROUPS in changes || STORAGE_KEYS.SETTINGS in changes)) return;
    if (closesPanel(changes[STORAGE_KEYS.SETTINGS])) { window.close(); return; }
    if (!(STORAGE_KEYS.SETTINGS in changes)) {
      const now = shownOf(changes[STORAGE_KEYS.GROUPS].newValue);
      const before = lastShown ?? shownOf(changes[STORAGE_KEYS.GROUPS].oldValue);
      lastShown = now;
      if (now === before) return;
    }
    clearTimeout(storageRedraw);
    storageRedraw = setTimeout(async function redraw() {
      // Not under a drag: that would remove what's being dragged.
      if (dragItem) { storageRedraw = setTimeout(redraw, 150); return; }
      settings = await getSettings();
      // Don't redraw the list under the create form; it repaints on the way back.
      if (!document.getElementById("view-main").hidden) await rerender();
      await announceAutoArchived();
    }, 150);
  });
}

/**
 * Whether a settings change hands the toolbar button back to the popup. The
 * open panel then closes itself: the button no longer toggles it, so it would
 * otherwise be left open with nothing in reach to shut it.
 * @param {{oldValue?: object, newValue?: object}|undefined} change The settings change, if any.
 * @returns {boolean}
 */
function closesPanel(change) {
  return !!change && change.oldValue?.toolbarAction === "sidepanel" && change.newValue?.toolbarAction !== "sidepanel";
}

/**
 * What the side panel's renderers may do, wired to the popup's own actions,
 * each acting on the group as stored now rather than as last drawn.
 * @param {object[]} active All active groups, including those hidden by a tag.
 * @returns {import("./panel.js").PanelContext}
 */
function panelContext(active) {
  // The panel stays open beside a service worker that writes groups too, so
  // the group it drew may be stale by the time you click: act on a fresh read.
  const fresh = async (group, tab) => {
    const g = await getGroup(group.id);
    const t = tab && g?.tabs.find((x) => x.id === tab.id);
    return { g, t };
  };
  return {
    settings,
    active,
    openTab: async (group, tab) => { const { g, t } = await fresh(group, tab); if (t) await openSwitcherTab(g, t); },
    openGroup: (groupId) => openGroupDetail(groupId),
    addCurrentTab: async (group) => { const { g } = await fresh(group); if (g) await addCurrentTabToGroup(g); },
    toggleDone: async (group, tab, done) => { const { g, t } = await fresh(group, tab); if (t) await toggleTabDone(g, t, done); },
    removeTab: (groupId, tabId) => removeTabFromGroup(groupId, tabId),
    saveSettings: async (patch) => { settings = await updateSettings(patch); },
    groupMenu: (anchor, group, moves) => openGroupMenu(anchor, group, moves),
    startDrag: (item, from) => startDrag(item, from),
    endDrag: () => endDrag(),
    tabMenu: (anchor, group, tab) => openTabMenu(anchor, group, tab),
  };
}

/** Labels for the header button, so the current view reads without opening it. */
const DENSITY_LABELS = { thumb: "Thumbnails", compact: "Compact", minimal: "Minimal" };
/** Labels for the board's row density, as the header button shows them. */
const ROW_LABELS = { comfortable: "Comfortable rows", compact: "Compact rows" };

/**
 * Reflect layout + density on the View button and the popover's tick marks, and
 * swap which layout is showing. Both axes are always readable: the button says
 * what you're looking at, the popover shows every option with the live one
 * ticked — no cycling, no guessing what the next click gives you.
 * @returns {void}
 */
function applyViewMode() {
  const list = viewMode === "list";
  document.getElementById("view-list").hidden = !list;
  document.getElementById("view-switcher").hidden = list;

  document.getElementById("view-btn-label").textContent = list
    ? `Board · ${ROW_LABELS[settings.popupRowStyle] ?? ROW_LABELS.comfortable}`
    : `Switcher · ${DENSITY_LABELS[settings.previewStyle] ?? "Compact"}`;
  document.getElementById("groups").classList.toggle("is-compact-rows", settings.popupRowStyle === "compact");
  // Row density only means something on the board.
  document.querySelectorAll("[data-rows], [data-rows-only]").forEach((el) => { el.hidden = !list; });

  document.querySelectorAll(".view-opt[data-layout]").forEach((b) => {
    const on = b.dataset.layout === viewMode;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-checked", String(on));
  });
  document.querySelectorAll(".view-opt[data-density]").forEach((b) => {
    const on = b.dataset.density === settings.previewStyle;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-checked", String(on));
  });
  document.querySelectorAll(".view-opt[data-rows]").forEach((b) => {
    const on = b.dataset.rows === (settings.popupRowStyle ?? "comfortable");
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-checked", String(on));
  });
}

/**
 * Switch layout, persist it, and repaint.
 * @param {"list"|"switcher"} mode The layout to switch to.
 * @returns {Promise<void>}
 */
async function setViewMode(mode) {
  if (mode === viewMode) return;
  viewMode = mode;
  settings = await updateSettings({ popupLayout: mode });
  applyViewMode();
  await renderMain();
}

/**
 * Switch board row density, persist it, and repaint.
 * @param {"comfortable"|"compact"} style The row density.
 * @returns {Promise<void>}
 */
async function setRowStyle(style) {
  if (style === settings.popupRowStyle) return;
  settings = await updateSettings({ popupRowStyle: style });
  applyViewMode();
  await renderMain();
}

/**
 * Switch tab density, persist it, and repaint.
 * @param {"thumb"|"compact"|"minimal"} style The density to switch to.
 * @returns {Promise<void>}
 */
async function setDensity(style) {
  if (style === settings.previewStyle) return;
  settings = await updateSettings({ previewStyle: style });
  applyViewMode();
  await renderMain();
}

/**
 * Hold the popup open tall enough to show a popover.
 *
 * The popover is absolutely positioned, so it adds nothing to the document's
 * height — and `.app` is a scroll container, so anything hanging past its box
 * is clipped rather than overlaid. With a short group list `.app` is only
 * ~140 px tall while the View popover is ~300 px, so two thirds of the menu
 * was cut off. Reserving the height on `.app` grows the document, which is
 * what makes the browser resize the popup window to fit.
 *
 * Measured rather than hardcoded so the reservation tracks the popover's real
 * contents. Cleared on close so the popup goes back to sizing to its list.
 * @param {HTMLElement|null} pop The open popover, or null to release.
 * @returns {void}
 */
function reserveRoomFor(pop) {
  const app = document.querySelector(".app");
  if (!pop) {
    app.style.minHeight = "";
    return;
  }
  // The header is sticky, so the popover hangs a fixed distance below .app's
  // top however far the list is scrolled — no scroll offset belongs here. A
  // long list is already taller than this and keeps its own height.
  const needed =
    pop.getBoundingClientRect().bottom -
    app.getBoundingClientRect().top +
    POPOVER_GUTTER;
  app.style.minHeight = `${Math.ceil(needed)}px`;
}

/**
 * Open or close the View popover.
 * @param {boolean} [show] Force a state; omit to toggle.
 * @returns {void}
 */
function toggleViewPop(show) {
  const pop = document.getElementById(SURFACE === "panel" ? "panel-view-pop" : "view-pop");
  const open = show ?? pop.hidden;
  pop.hidden = !open;
  document.getElementById("view-btn").setAttribute("aria-expanded", String(open));
  if (SURFACE === "popup") reserveRoomFor(open ? pop : null);
}

/**
 * Order groups: pinned first, then most-recently-opened (falling back to
 * creation time for never-opened groups).
 * @param {import("../lib/models.js").TabGroup[]} groups The groups.
 * @returns {import("../lib/models.js").TabGroup[]} A new sorted array.
 */
function sortGroups(groups) {
  return [...groups].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt)
  );
}

/**
 * Reopen every tab in a group (the group itself is kept). Triggered from an
 * unfolded row's Open all button or the O key; the modal has its own flow.
 * @param {import("../lib/models.js").TabGroup} group The group to open.
 * @returns {Promise<void>}
 */
async function openAllTabs(group) {
  const now = Date.now();
  await openTrackedTabs(group, group.tabs);
  for (const tab of group.tabs) tab.lastOpenedAt = now;
  group.lastOpenedAt = now;
  await upsertGroup(group);
  rerender();
}

/**
 * Attach click handlers to the controls that exist in the static HTML.
 * @returns {void}
 */
function wireStaticControls() {
  document.getElementById("new-group-btn").addEventListener("click", () => openCreateView());
  document.getElementById("empty-new-btn").addEventListener("click", () => openCreateView());
  document.getElementById("back-btn").addEventListener("click", showMainView);
  document.getElementById("cancel-btn").addEventListener("click", showMainView);
  document.getElementById("create-btn").addEventListener("click", onCreate);
  document.getElementById("f-tabs-all").addEventListener("click", toggleSelectAll);
  document.getElementById("f-count-dec").addEventListener("click", () => stepCount(-1));
  document.getElementById("f-count-inc").addEventListener("click", () => stepCount(1));
  document.getElementById("f-deadline").addEventListener("input", syncReminderLine);
  attachDatePicker(document.getElementById("f-deadline"));

  document.getElementById("settings-btn").addEventListener("click", () => chrome.runtime.openOptionsPage());
  document.getElementById("groups").addEventListener("keydown", onBoardKey);
  wireDropBar();
  // Closing the popup is not a reason to leave a removed tab's preview pinned.
  window.addEventListener("pagehide", () => { leaving = true; flushToastExpire(); });

  document.getElementById("archived-toggle").addEventListener("click", () => {
    archivedExpanded = !archivedExpanded;
    renderMain();
  });

  document.getElementById("view-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleViewPop();
  });
  document.getElementById("view-pop").addEventListener("click", (e) => e.stopPropagation());
  document.getElementById("panel-view-pop").addEventListener("click", (e) => {
    e.stopPropagation();
    if (!e.target.closest(".view-opt")) return;
    const hadFocus = e.currentTarget.contains(document.activeElement);
    toggleViewPop(false);
    if (hadFocus) document.getElementById("view-btn").focus();
  });
  document.querySelectorAll(".view-opt[data-layout]").forEach((b) => {
    b.addEventListener("click", () => { setViewMode(b.dataset.layout); toggleViewPop(false); });
  });
  document.querySelectorAll(".view-opt[data-density]").forEach((b) => {
    b.addEventListener("click", () => { setDensity(b.dataset.density); toggleViewPop(false); });
  });
  document.querySelectorAll(".view-opt[data-rows]").forEach((b) => {
    b.addEventListener("click", () => { setRowStyle(b.dataset.rows); toggleViewPop(false); });
  });
  document.addEventListener("click", () => toggleViewPop(false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    // The toast first: it's the newest thing on screen and sits over the header.
    if (dismissToast()) { e.preventDefault(); return; }
    toggleViewPop(false);
  });
}

/**
 * Ask the service worker to open the group-detail page in a new tab, then
 * close the popup (the popup would close when focus leaves it anyway, but
 * explicit close makes the handoff predictable).
 * @param {string} groupId The group to show.
 * @returns {Promise<void>}
 */
async function openGroupDetail(groupId) {
  await chrome.runtime.sendMessage({ type: "OPEN_GROUP_MODAL", groupId });
  if (SURFACE === "popup") window.close();
}

// ============================================================
// View switching
// ============================================================

/**
 * Show the main view and hide the create form.
 * @returns {void}
 */
function showMainView() {
  document.getElementById("view-create").hidden = true;
  document.getElementById("view-main").hidden = false;
}

/**
 * Reset the create form to defaults, build its dynamic controls, and show it.
 * @returns {Promise<void>}
 */
async function openCreateView() {
  form.color = GROUP_COLORS[0].key;
  form.mode = settings.defaultMode;

  document.getElementById("f-name").value = "";
  document.getElementById("f-deadline").value = "";
  // Clamped on the way in: the default comes from options, which is a separate
  // surface and may hold a value from before these bounds existed.
  document.getElementById("f-count").value =
    String(Math.max(COUNT_MIN, Math.min(COUNT_MAX, settings.defaultReminderCount)));
  syncCountStepper();
  document.getElementById("f-follow").checked = false;

  buildSwatches();
  buildModeToggle();
  syncReminderLine();
  await buildTabPicker();

  document.getElementById("view-main").hidden = true;
  document.getElementById("view-create").hidden = false;
  document.getElementById("f-name").focus();
}

// ============================================================
// Create-form builders
// ============================================================

/**
 * Render the color swatches and keep `form.color` in sync with the selection.
 * @returns {void}
 */
function buildSwatches() {
  const wrap = document.getElementById("f-colors");
  wrap.innerHTML = "";
  GROUP_COLORS.forEach((c) => {
    // A button, not a div: the color choice has to be reachable by keyboard.
    const el = document.createElement("button");
    el.type = "button";
    el.className = "swatch" + (c.key === form.color ? " is-active" : "");
    el.style.background = c.hex;
    el.title = c.label;
    el.setAttribute("aria-label", `${c.label} group color`);
    el.setAttribute("aria-pressed", String(c.key === form.color));
    el.addEventListener("click", () => {
      form.color = c.key;
      wrap.querySelectorAll(".swatch").forEach((s) => {
        s.classList.remove("is-active");
        s.setAttribute("aria-pressed", "false");
      });
      el.classList.add("is-active");
      el.setAttribute("aria-pressed", "true");
    });
    wrap.appendChild(el);
  });
}

/** Reminder count bounds, mirrored by the stepper and the create clamp. */
const COUNT_MIN = 0;
const COUNT_MAX = 10;

/**
 * Nudge the reminder-count stepper by `delta`, clamped to [COUNT_MIN, COUNT_MAX].
 * @param {number} delta +1 or -1.
 * @returns {void}
 */
function stepCount(delta) {
  const input = document.getElementById("f-count");
  const next = Math.max(COUNT_MIN, Math.min(COUNT_MAX, (Number(input.value) || 0) + delta));
  input.value = String(next);
  syncCountStepper();
  syncReminderLine();
}

/**
 * Redraw the form's reminder line from the deadline, count and mode as they stand.
 * @returns {void}
 */
function syncReminderLine() {
  const value = document.getElementById("f-deadline").value;
  const deadline = value ? new Date(value).getTime() : null;
  const count = Number(document.getElementById("f-count").value) || 0;
  const now = Date.now();
  const times = deadline ? computeReminderTimes(deadline, count, form.mode, now) : [];
  paintReminderLine(document.getElementById("f-rline"), { now, deadline, times });
}

/**
 * Reflect the current count in the stepper: disable +/- at the bounds.
 * @returns {void}
 */
function syncCountStepper() {
  const n = Number(document.getElementById("f-count").value) || 0;
  document.getElementById("f-count-dec").disabled = n <= COUNT_MIN;
  document.getElementById("f-count-inc").disabled = n >= COUNT_MAX;
}

/**
 * Render the reminder-mode toggle and keep `form.mode` in sync.
 * @returns {void}
 */
function buildModeToggle() {
  const wrap = document.getElementById("f-mode");
  wrap.innerHTML = "";
  Object.values(MODES).forEach((m) => {
    const btn = document.createElement("button");
    btn.className = "toggle-opt" + (m.key === form.mode ? " is-active" : "");
    btn.textContent = m.label;
    btn.title = m.description;
    btn.addEventListener("click", () => {
      form.mode = m.key;
      wrap.querySelectorAll(".toggle-opt").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      syncReminderLine();
    });
    wrap.appendChild(btn);
  });
}

/**
 * Query the current window's tabs and render the checkbox picker. Skips the
 * extension's own pages.
 * @returns {Promise<void>}
 */
async function buildTabPicker() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  // Web pages and local files, matching the detail page's add-tab picker:
  // chrome:// and extension pages cannot be reopened from a saved link, so
  // offering them would save a row that can never be restored — and close the
  // tab to do it.
  form.openTabs = tabs.filter((t) => isSaveableUrl(t.url));

  const list = document.getElementById("f-tabs");
  list.innerHTML = "";

  // A brand-new profile can be sitting on nothing but the new-tab page, which
  // the filter above drops. Say so — an empty box reads as a broken picker,
  // and the alternative is bouncing the user off "Select at least one tab."
  if (form.openTabs.length === 0) {
    const li = document.createElement("li");
    li.className = "tab-row tab-row-empty";
    li.textContent = "No saveable pages open — visit a site, then come back.";
    list.appendChild(li);
    updateTabCountLabel();
    return;
  }

  form.openTabs.forEach((tab) => {
    const li = document.createElement("li");
    li.className = "tab-row";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "check";
    cb.value = String(tab.id);

    const icon = document.createElement("img");
    icon.src = tab.favIconUrl || "";
    icon.onerror = () => { icon.style.visibility = "hidden"; };

    const title = document.createElement("span");
    title.textContent = tab.title || tab.url;

    li.append(cb, icon, title);
    li.addEventListener("click", (e) => {
      if (e.target !== cb) cb.checked = !cb.checked;
      updateTabCountLabel();
    });
    cb.addEventListener("change", updateTabCountLabel);
    list.appendChild(li);
  });
  updateTabCountLabel();
}

/**
 * Update the "(N selected)" label next to the tab picker.
 * @returns {void}
 */
function updateTabCountLabel() {
  const boxes = [...document.querySelectorAll("#f-tabs input[type=checkbox]")];
  const n = boxes.filter((cb) => cb.checked).length;
  document.getElementById("tab-count-label").textContent = n ? `(${n} selected)` : "";

  // "Select all" only reads as an offer while something is unticked.
  const allBtn = document.getElementById("f-tabs-all");
  allBtn.hidden = boxes.length === 0;
  allBtn.textContent = n === boxes.length && n > 0 ? "Select none" : "Select all";

  syncCreateButton();
}

/**
 * Put the consequence on the button. Saving a group closes the tabs it saves,
 * which used to be discoverable only after the fact; the label now carries the
 * count so the destructive half is visible before the click.
 * @returns {void}
 */
function syncCreateButton() {
  const btn = document.getElementById("create-btn");
  const n = document.querySelectorAll("#f-tabs input:checked").length;
  btn.textContent = n === 0 ? "Save group" : `Save & close ${n} tab${n === 1 ? "" : "s"}`;
}

/**
 * Tick or untick every tab in the picker.
 * @returns {void}
 */
function toggleSelectAll() {
  const boxes = [...document.querySelectorAll("#f-tabs input[type=checkbox]")];
  const selectAll = boxes.some((cb) => !cb.checked);
  boxes.forEach((cb) => { cb.checked = selectAll; });
  updateTabCountLabel();
}

// ============================================================
// Create a group (always "saved": snapshot, then close the tabs)
// ============================================================

/**
 * Validate the form, snapshot the chosen tabs, pin their previews, close the
 * tabs, persist the group, and ask the worker to schedule reminders.
 * @returns {Promise<void>}
 */
async function onCreate() {
  const name = document.getElementById("f-name").value.trim();
  const deadlineStr = document.getElementById("f-deadline").value;
  const reminderCount = Math.max(
    COUNT_MIN, Math.min(COUNT_MAX, Number(document.getElementById("f-count").value) || 0)
  );
  const checked = [...document.querySelectorAll("#f-tabs input:checked")];

  if (!name) return flash("Give the group a name.");
  if (checked.length === 0) return flash("Select at least one tab.");

  const tabIds = checked.map((cb) => Number(cb.value));
  const chosenTabs = form.openTabs.filter((t) => tabIds.includes(t.id));

  const savedTabs = chosenTabs.map((t) => {
    const st = createSavedTab(t);
    st.previewKey = previewKeyForUrl(t.url);
    return st;
  });

  const group = createTabGroup({
    name,
    color: form.color,
    deadline: deadlineStr ? new Date(deadlineStr).getTime() : null,
    reminderMode: form.mode,
    reminderCount,
    tabs: savedTabs,
    followNavigation: document.getElementById("f-follow").checked,
  });

  // Keep these tabs' previews from being evicted, then close the tabs.
  await pinPreviews(savedTabs.map((t) => t.previewKey));
  await chrome.tabs.remove(tabIds);

  await upsertGroup(group);

  if (group.deadline && reminderCount > 0) {
    await chrome.runtime.sendMessage({ type: "SCHEDULE_REMINDERS", group });
  }

  switcherGroupId = group.id;
  showMainView();
  await renderMain();
}

/**
 * Render the tag-filter chip row from the tags present on active groups. Hidden
 * when there are no tags. Clicking a chip toggles the filter.
 * @param {import("../lib/models.js").TabGroup[]} active The non-archived groups.
 * @returns {void}
 */
function renderTagFilter(active) {
  const row = document.getElementById("tag-filter");
  const tags = [...new Set(active.flatMap((g) => g.tags))].sort((a, b) => a.localeCompare(b));
  row.innerHTML = "";
  if (tags.length === 0) {
    row.hidden = true;
    return;
  }
  row.hidden = false;
  const makeChip = (label, value) => {
    const chip = document.createElement("button");
    chip.className = "filter-chip" + (activeTagFilter === value ? " is-active" : "");
    chip.textContent = label;
    chip.addEventListener("click", () => {
      activeTagFilter = activeTagFilter === value ? null : value;
      renderMain();
    });
    return chip;
  };
  row.appendChild(makeChip("All", null));
  tags.forEach((t) => row.appendChild(makeChip(t, t)));
}

// ============================================================
// The main view — group chips over the selected group's tabs
// ============================================================

/**
 * Render whichever layout is active, plus the parts both share (tag filter,
 * archived section, empty state).
 * @returns {Promise<void>}
 */
async function renderMain() {
  const groups = await getGroups();
  const active = groups.filter((g) => !g.archived);
  const archived = groups.filter((g) => g.archived);

  // Drop a stale tag filter if nothing carries that tag anymore.
  if (activeTagFilter && !active.some((g) => g.tags.includes(activeTagFilter))) {
    activeTagFilter = null;
  }
  renderTagFilter(active);
  renderArchived(archived);

  const sorted = sortGroups(active);
  const shown = activeTagFilter ? sorted.filter((g) => g.tags.includes(activeTagFilter)) : sorted;
  document.getElementById("sw-empty").hidden = groups.length > 0;

  if (SURFACE === "panel") renderPanel(shown, panelContext(sorted), sortGroups(archived));
  else if (viewMode === "list") renderGroupList(shown);
  else renderSwitcher(shown, archived);
}

/**
 * Board layout: groups with a deadline as Departures, soonest first, then the
 * rest as Collections. A heading only appears over a section with rows in it.
 * @param {import("../lib/models.js").TabGroup[]} shown The groups to list.
 * @returns {void}
 */
function renderGroupList(shown) {
  const wrap = document.getElementById("groups");
  wrap.innerHTML = "";
  boardGroups = new Map(shown.map((g) => [g.id, g]));
  const departures = shown.filter((g) => g.deadline != null).sort((a, b) => compareDepartures(a, b));
  const collections = shown.filter((g) => g.deadline == null);
  if (departures.length) {
    wrap.appendChild(boardHead("Due in", "Deadlines", departures.length));
    departures.forEach((g) => wrap.appendChild(renderBoardRow(g)));
  }
  if (collections.length) {
    wrap.appendChild(boardHead("Visited", "Collections", collections.length));
    collections.forEach((g) => wrap.appendChild(renderBoardRow(g)));
  }
  if (focusRowId) {
    wrap.querySelector(`.dep-row[data-group-id="${CSS.escape(focusRowId)}"] .row-toggle`)?.focus();
    focusRowId = null;
  }
}

/**
 * A section heading over board rows, laid out on the rows' own columns.
 * @param {string} timeLabel What the time column means here.
 * @param {string} title The section name.
 * @param {number} count How many rows follow.
 * @returns {HTMLElement} The heading row.
 */
function boardHead(timeLabel, title, count) {
  const head = document.createElement("div");
  head.className = "board-head";
  head.innerHTML =
    `<span>${escapeHtml(timeLabel)}</span>` +
    `<span><span class="board-head-title">${escapeHtml(title)}</span> · ${count}</span>` +
    `<span>Tabs</span><span class="board-head-status">Status</span>`;
  return head;
}

/**
 * Switcher layout: a row of group chips and one group's tabs with previews.
 * Archived groups are selectable here too — picking one shows it in the same
 * panel, with Restore in place of Archive.
 * @param {import("../lib/models.js").TabGroup[]} shown The active groups.
 * @param {import("../lib/models.js").TabGroup[]} archived The archived groups.
 * @returns {void}
 */
function renderSwitcher(shown, archived) {
  const chips = document.getElementById("sw-chips");
  const panel = document.getElementById("sw-panel");

  // Nothing at all: the shared empty state is showing and it carries its own
  // "New group" button, so the chip row stays out of the way rather than
  // offering a lone "+" above it. Anything less than fully empty still gets
  // the trailing chip below.
  if (shown.length === 0 && archived.length === 0) {
    chips.innerHTML = "";
    panel.innerHTML = "";
    return;
  }

  // The selection may be an archived group, so fall back across both sets.
  const selectable = [...shown, ...archived];
  if (!selectable.some((g) => g.id === switcherGroupId)) {
    switcherGroupId = selectable[0]?.id ?? null;
  }

  chips.innerHTML = "";
  shown.forEach((g) => chips.appendChild(groupChip(g)));

  const selected = selectable.find((g) => g.id === switcherGroupId);
  if (selected) renderSwitcherPanel(panel, selected);
  else panel.innerHTML = "";
}

/**
 * Build one selectable group chip.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @returns {HTMLElement} The chip button.
 */
function groupChip(g) {
  const active = g.id === switcherGroupId;
  const chip = document.createElement("button");
  chip.className = "sw-chip" + (active ? " is-active" : "");
  chip.setAttribute("aria-pressed", String(active));
  chip.innerHTML =
    `<span class="sw-chip-dot" style="background:${GROUP_COLOR_HEX[g.color]}"></span>` +
    `<span class="sw-chip-name">${escapeHtml(g.name)}</span>` +
    `<span class="sw-chip-count mono">${g.tabs.length}</span>`;
  chip.addEventListener("click", () => { switcherGroupId = g.id; renderMain(); });
  return chip;
}

/**
 * Build the per-group action buttons. Both layouts call this, so a group can do
 * the same things whichever one you are in — the layouts differ in how they
 * show groups, not in what you are allowed to do to one. Order is fixed for the
 * same reason: the archive button should not move when you switch view.
 *
 * Only `expand` differs, and only in weight: the switcher shows one group and
 * can afford a labelled button, while a list card repeats per group and cannot.
 * Same icon, same tooltip, same last position either way.
 * @param {import("../lib/models.js").TabGroup} group The group to act on.
 * @param {{labelledExpand?: boolean}} [opts] Render expand as a labelled button.
 * @returns {HTMLButtonElement[]} The buttons, in display order.
 */
function groupActionButtons(group, { labelledExpand = false } = {}) {
  const icon = (action, title, svg, onClick, extraClass = "") => {
    const b = document.createElement("button");
    b.className = `icon-btn${extraClass}`;
    b.dataset.action = action;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = svg;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e.currentTarget); });
    return b;
  };

  // The shared list, as icons; Delete is only in the ⋯ menu, so a slip of the
  // pointer along the tray can't reach it.
  // Tray icons keep one data-action per control whatever its state (pin for
  // Pin/Unpin and so on); the click does what the icon currently says.
  const BASE = { unpin: "pin", unfollow: "follow", restore: "archive" };
  const out = groupMenuItems(group, "popup")
    .filter((item) => !item.divider && item.id !== "delete")
    .map((item) => {
      if (BASE[item.id] === "follow" || item.id === "follow") {
        // One label whatever its state, so the layouts compare equal; the
        // state is carried by aria-pressed and the tooltip instead.
        const follow = icon("follow", "Follow navigation", ACTION_ICONS.follow,
          () => runGroupAction(group, item.id), group.followNavigation ? " is-active" : "");
        follow.setAttribute("aria-pressed", String(!!group.followNavigation));
        follow.title = followTitle(group);
        return follow;
      }
      const btn = icon(BASE[item.id] ?? item.id, item.label, item.icon, () => runGroupAction(group, item.id),
        item.id === "unpin" ? " is-active" : "");
      if (item.id === "open" && labelledExpand) {
        btn.className = "sw-expand";
        btn.innerHTML = `${item.icon}<span>${item.label}</span>`;
      }
      return btn;
    });

  const more = icon("more", "More actions", ACTION_ICONS.more, (btn) => openGroupMenu(btn, group));
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  out.push(more);
  return out;
}

/**
 * Open a group's full action menu under a button or at a point.
 * @param {HTMLElement|{x: number, y: number}} anchor The ⋯ button, or where a
 *   right-click happened.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {{items: object[], run: (id: string) => void}} [moves] The side
 *   panel's Move up and Move down, when the order is yours to set.
 * @returns {void}
 */
function openGroupMenu(anchor, group, moves) {
  const items = [...(moves?.items ?? []), ...groupMenuItems(group, SURFACE)];
  openFloatingMenu(anchor, items, (id) => (id.startsWith("move-") ? moves.run(id) : runGroupAction(group, id)), {
    label: `Actions for ${group.name}`,
    // Reserving room makes the popup window grow, which fires a resize.
    keepOnResize: SURFACE === "popup",
    onOpen: (menu) => { if (SURFACE === "popup") reserveRoomFor(menu); },
    onClose: () => { if (SURFACE === "popup") reserveRoomFor(null); },
  });
}

/**
 * Open a saved tab's action menu (side panel) under a button or at a point.
 * @param {HTMLElement|{x: number, y: number}} anchor Where to open it.
 * @param {import("../lib/models.js").TabGroup} group The tab's group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {void}
 */
function openTabMenu(anchor, group, tab) {
  openFloatingMenu(anchor, tabMenuItems(tab), (id) => runTabAction(group, tab, id), {
    label: `Actions for ${tab.title || tab.url}`,
  });
}

/**
 * Do one of a group's shared actions — the same entry point for the tray
 * icons, the ⋯ menu, the side panel and the drop bar.
 * @param {import("../lib/models.js").TabGroup} group The group (as drawn; the
 *   actions that change it read it fresh).
 * @param {string} id The action's id from lib/group-actions.js.
 * @returns {Promise<void>}
 */
async function runGroupAction(group, id) {
  if (id === "add") {
    // Saved whole, so it must start from the stored group: the drawn one can
    // be behind (the side panel doesn't redraw for scroll positions).
    const fresh = await getGroup(group.id);
    if (fresh) await addCurrentTabToGroup(fresh);
  }
  else if (id === "pin" || id === "unpin") {
    await updateGroup(group.id, (g) => {
      if (g.pinned === (id === "pin")) return false;
      g.pinned = id === "pin";
    });
    rerender();
  } else if (id === "follow" || id === "unfollow") await setFollowing(group, id === "follow");
  else if (id === "archive") await archiveWithUndo(group);
  else if (id === "restore") await restoreWithToast(group);
  else if (id === "open") await openGroupDetail(group.id);
  else if (id === "delete") await deleteWithUndo(group);
}

/**
 * Do one of a saved tab's actions: open it, tick it off (or back on), or
 * take it out of its group.
 * @param {import("../lib/models.js").TabGroup} group The tab's group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @param {string} id "open", "done" or "remove".
 * @returns {Promise<void>}
 */
async function runTabAction(group, tab, id) {
  if (id === "open") {
    const g = await getGroup(group.id);
    const t = g?.tabs.find((x) => x.id === tab.id);
    if (t) await openSwitcherTab(g, t);
  } else if (id === "done") await setDoneWithUndo(group.id, tab.id);
  else if (id === "remove") await removeTabFromGroup(group.id, tab.id);
}

/**
 * Archive a group, with an Undo that puts it back as it was.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {Promise<void>}
 */
async function archiveWithUndo(group) {
  const before = await setGroupArchived(group.id, true);
  if (!before) return;
  // Open the archived section, so you can see where it went.
  archivedExpanded = true;
  await rerender();
  showToast(`Archived "${group.name}"`, {
    actionLabel: "Undo",
    onAction: async () => { await revertArchive(before); await rerender(); },
  });
}

/**
 * Bring an archived group back into the main list.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {Promise<void>}
 */
async function restoreWithToast(group) {
  if (!(await setGroupArchived(group.id, false))) return;
  await rerender();
  showToast(`Restored "${group.name}"`);
}

/**
 * Delete a group at once, with an Undo that puts it back where it was. Its
 * previews are let go only when the Undo has expired.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {Promise<void>}
 */
async function deleteWithUndo(group) {
  const snap = await deleteGroupWithSnapshot(group.id);
  if (!snap) return;
  await rerender();
  showToast(`Deleted "${group.name}"`, {
    actionLabel: "Undo",
    onAction: async () => { await restoreDeletedGroup(snap); await rerender(); },
    onExpire: () => releaseDeletedGroup(snap),
  });
}

/**
 * Flip a tab's done state, with an Undo that flips it back.
 * @param {string} groupId The tab's group.
 * @param {string} tabId The tab.
 * @returns {Promise<void>}
 */
async function setDoneWithUndo(groupId, tabId) {
  let done = false;
  const set = (value) => updateGroup(groupId, (g) => {
    const t = g.tabs.find((x) => x.id === tabId);
    if (!t) return false;
    t.done = value;
  });
  const stored = await updateGroup(groupId, (g) => {
    const t = g.tabs.find((x) => x.id === tabId);
    if (!t) return false;
    t.done = done = !t.done;
  });
  if (!stored) return;
  await rerender();
  showToast(done ? "Marked done" : "Marked not done", {
    actionLabel: "Undo",
    onAction: async () => { await set(!done); await rerender(); },
  });
}

/**
 * The line under a row's name: what its main button would open. A following
 * collection resumes the tab you were last in; a bookmark collection has no
 * order, so it just says how many it holds.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {import("../lib/models.js").SavedTab|null} next Its next undone tab.
 * @returns {string} The line.
 */
function rowNextText(group, next) {
  if (!group.tabs.length) return "No tabs yet";
  if (group.deadline == null) {
    const resume = group.followNavigation ? resumeTab(group) : null;
    if (resume) return `Resume: ${resume.title}`;
    if (!group.followNavigation) return `${group.tabs.length} ${group.tabs.length === 1 ? "tab" : "tabs"}`;
  }
  return next ? `Next: ${next.title}` : "Every tab done";
}

/**
 * One board row: the group's clock, its name and what is next, its tab count,
 * and its actions one hover away. The name is the fold toggle; unfolded, the
 * row shows its tabs and the three things you most often do next.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {{archived?: boolean}} [opts] Archived rows get Restore in their tray.
 * @returns {HTMLElement} The row.
 */
function renderBoardRow(group, { archived = false } = {}) {
  const open = expandedGroups.has(group.id);
  const row = document.createElement("div");
  row.className = "group dep-row" + (open ? " is-open" : "") + (archived ? " is-archived" : "");
  row.dataset.groupId = group.id;
  const done = group.tabs.filter((t) => t.done).length;
  const next = nextUndoneTab(group);

  const head = document.createElement("div");
  head.className = "dep-row-head";

  // The time column: a departure for a group with a deadline, the last visit
  // for a collection — a collection has nowhere to be by any time.
  const time = document.createElement("div");
  time.className = "dep-row-time";
  const clock = document.createElement("span");
  clock.className = "dep-row-clock";
  const status = document.createElement("span");
  status.className = "dep-row-status";
  if (group.deadline != null) {
    paintDeparture(clock, group, "short");
    paintDeparture(status, group, "flap");
  } else {
    const visit = visitStatus(group.lastOpenedAt ?? null);
    clock.classList.add("dep-visit");
    paintVisit(clock, group.lastOpenedAt ?? null, "short");
    status.classList.add("dep-visit-status");
    status.textContent = visit.flap;
  }
  time.append(clock, status);

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "row-toggle";
  toggle.setAttribute("aria-expanded", String(open));
  const nextText = rowNextText(group, next);
  toggle.innerHTML =
    `<svg class="row-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>` +
    `<span class="row-bar" style="background:${GROUP_COLOR_HEX[group.color]}"></span>` +
    `<span class="row-name">${escapeHtml(group.name)}</span>` +
    `<span class="row-next">${escapeHtml(nextText)}</span>`;
  toggle.addEventListener("click", () => toggleRow(group.id));

  const count = document.createElement("span");
  count.className = "row-count mono";
  count.textContent = `${done}/${group.tabs.length}`;

  head.append(time, toggle, count);
  // Folded, the actions are one hover away. Unfolded, they move into the
  // row's button bar instead (renderRowBody), so none is offered twice.
  if (!open) {
    const actions = document.createElement("div");
    actions.className = "group-actions";
    actions.append(...groupActionButtons(group));
    head.appendChild(actions);
  }
  row.appendChild(head);
  if (open) row.appendChild(renderRowBody(group));
  return row;
}

/**
 * An unfolded row's body: its tabs at the chosen tab density, then Open all
 * and + This tab (a collection adds Resume and Random first), and at the far
 * end the row's other actions as icons (pin, archive or restore, expand view).
 * There is no "Continue" here: the tabs are right above, so pick one.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {HTMLElement} The body.
 */
function renderRowBody(group) {
  const body = document.createElement("div");
  body.className = "dep-row-body";
  body.appendChild(buildTabTiles(group, tileGridClass(), "group-tablist"));

  const bar = document.createElement("div");
  bar.className = "dep-row-bar";
  const button = (label, cls, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  };
  if (group.deadline == null) {
    // A collection: pick up the tab you were last in (if it follows you), or
    // dip in at random — there is no order to continue in.
    const resume = group.followNavigation ? resumeTab(group) : null;
    if (resume) bar.appendChild(button("Resume", "row-btn row-btn-primary", () => openSwitcherTab(group, resume)));
    if (group.tabs.length) {
      const random = button("Random", `row-btn row-random${resume ? "" : " row-btn-primary"}`, () => {
        const pick = pickRandom(group);
        if (pick) openSwitcherTab(group, pick);
      });
      random.title = "Open a random one";
      bar.appendChild(random);
    }
  }
  // Follow gets words here rather than an icon: unfolded is where people look
  // at a group closely enough to decide it should keep up with them.
  const following = !!group.followNavigation;
  const follow = button("", `row-btn row-follow${following ? " is-on" : ""}`, () => setFollowing(group, !following));
  follow.innerHTML = `${FOLLOW_SVG}<span>${following ? "Following" : "Follow"}</span>`;
  follow.setAttribute("aria-pressed", String(following));
  follow.title = followTitle(group);
  bar.append(
    button("Open all", "row-btn", () => openAllTabs(group)),
    button("+ This tab", "row-btn", () => addCurrentTabToGroup(group)),
    follow,
  );
  // The rest of the row's actions, at the bar's far end. Add-tab and follow
  // are already buttons on this bar, so their icons are left out.
  const icons = document.createElement("div");
  icons.className = "row-icons";
  icons.append(...groupActionButtons(group).filter((b) => !["add", "follow"].includes(b.dataset.action)));
  bar.appendChild(icons);
  body.appendChild(bar);
  return body;
}

/**
 * Keyboard control for the board: arrows (or j/k) move between rows, right
 * and left fold, A adds the current tab to the focused group, O opens it all.
 * Enter and Space already work — the row's name is a button.
 * @param {KeyboardEvent} e The keydown.
 * @returns {void}
 */
function onBoardKey(e) {
  const toggle = e.target.closest?.(".row-toggle");
  if (!toggle || e.ctrlKey || e.metaKey || e.altKey) return;
  const toggles = [...document.querySelectorAll("#groups .row-toggle")];
  const i = toggles.indexOf(toggle);
  const id = toggle.closest(".dep-row").dataset.groupId;
  const open = toggle.getAttribute("aria-expanded") === "true";
  const group = boardGroups.get(id);
  switch (e.key) {
    case "ArrowDown": case "j": toggles[i + 1]?.focus(); break;
    case "ArrowUp": case "k": toggles[i - 1]?.focus(); break;
    case "ArrowRight": if (!open) toggleRow(id); break;
    case "ArrowLeft": if (open) toggleRow(id); break;
    case "a": case "A": if (group) addCurrentTabToGroup(group); break;
    case "o": case "O": if (group) openAllTabs(group); break;
    default: return;
  }
  e.preventDefault();
}

/**
 * Fold or unfold a board row, remember it, and keep focus on its toggle.
 * @param {string} groupId The group id.
 * @returns {void}
 */
function toggleRow(groupId) {
  if (expandedGroups.has(groupId)) expandedGroups.delete(groupId);
  else expandedGroups.add(groupId);
  localStorage.setItem("tabbit-expanded-groups", JSON.stringify([...expandedGroups]));
  focusRowId = groupId;
  rerender();
}

/**
 * Render the collapsible archived section, or hide it when nothing is archived.
 * It follows whichever layout is active: cards in list view, chips in switcher.
 * @param {import("../lib/models.js").TabGroup[]} archived The archived groups.
 * @returns {void}
 */
function renderArchived(archived) {
  const section = document.getElementById("archived-section");
  const toggle = document.getElementById("archived-toggle");
  const body = document.getElementById("archived-body");

  // The side panel lists archived groups itself, in its own layout.
  if (archived.length === 0 || SURFACE === "panel") {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  document.getElementById("archived-count").textContent = String(archived.length);
  toggle.setAttribute("aria-expanded", String(archivedExpanded));
  toggle.classList.toggle("is-open", archivedExpanded);
  body.hidden = !archivedExpanded;

  body.innerHTML = "";
  if (!archivedExpanded) return;
  const sorted = sortGroups(archived);
  if (viewMode === "list") {
    body.className = "";
    sorted.forEach((g) => body.appendChild(renderBoardRow(g, { archived: true })));
  } else {
    body.className = "sw-chips archived-chips";
    sorted.forEach((g) => body.appendChild(groupChip(g)));
  }
}

/**
 * Render the selected group's header + tab preview tiles inside the panel.
 * @param {HTMLElement} panel The panel container.
 * @param {import("../lib/models.js").TabGroup} group The selected group.
 * @returns {void}
 */
function renderSwitcherPanel(panel, group) {
  panel.innerHTML = "";
  const doneCount = group.tabs.filter((t) => t.done).length;

  const head = document.createElement("div");
  head.className = "sw-head";
  head.innerHTML = `
    <div class="sw-head-id">
      <div class="sw-head-title">
        <span class="group-color" style="background:${GROUP_COLOR_HEX[group.color]}"></span>
        <span class="sw-head-name">${escapeHtml(group.name)}</span>
      </div>
      <div class="sw-head-meta">
        <span class="mono">${group.tabs.length} tabs</span>
        <span class="sw-head-sep">·</span>
        <span class="mono sw-head-done">${doneCount}/${group.tabs.length} done</span>
      </div>
    </div>
  `;
  // No deadline, no departure line: the switcher's meta row stays short.
  if (group.deadline != null) {
    const sep = document.createElement("span");
    sep.className = "sw-head-sep";
    sep.textContent = "·";
    const short = document.createElement("span");
    paintDeparture(short, group, "short");
    const flap = document.createElement("span");
    paintDeparture(flap, group, "flap");
    head.querySelector(".sw-head-meta").append(sep, short, flap);
  }
  // The panel shows one group at a time, so its actions stay put rather than
  // waiting on hover — there is no repetition here to quieten.
  const actions = document.createElement("div");
  actions.className = "sw-head-actions";
  actions.append(...groupActionButtons(group, { labelledExpand: true }));
  head.appendChild(actions);
  panel.appendChild(head);

  panel.appendChild(buildTabTiles(group, tileGridClass()));
}

/**
 * The grid class string for the chosen density. Deriving this from the group's
 * size was tried and dropped: how much detail you want depends on whether you
 * already know the pages, which the tab count can't tell you.
 * @returns {string} The grid class string.
 */
function tileGridClass() {
  const style = settings.previewStyle;
  return "sw-tiles" +
    (style !== "thumb" ? " is-compact" : "") +
    (style === "minimal" ? " is-minimal" : "");
}

/**
 * Build a group's tab tiles: active tabs first, with any done tabs tucked into
 * a collapsible "Done" dropdown (collapsed by default, state remembered).
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {string} gridClass The grid class for active and done tile grids.
 * @param {string} [wrapperClass] Optional class for the outer wrapper.
 * @returns {HTMLElement} The wrapper element.
 */
function buildTabTiles(group, gridClass, wrapperClass = "") {
  const wrap = document.createElement("div");
  if (wrapperClass) wrap.className = wrapperClass;
  const compact = gridClass.includes("is-compact");

  const active = group.tabs.filter((t) => !t.done);
  const done = group.tabs.filter((t) => t.done);

  const grid = document.createElement("div");
  grid.className = gridClass;
  if (group.tabs.length === 0) {
    grid.innerHTML = `<div class="sw-tiles-empty">No tabs in this group.</div>`;
  } else if (active.length === 0) {
    grid.innerHTML = `<div class="sw-tiles-empty">All tabs done.</div>`;
  } else {
    active.forEach((tab) => grid.appendChild(renderSwitcherTile(group, tab, compact)));
  }
  wrap.appendChild(grid);

  if (done.length > 0) {
    const collapsed = localStorage.getItem("tabbit-done-open") !== "1";
    const section = document.createElement("div");
    section.className = "sw-done" + (collapsed ? " is-collapsed" : "");

    const toggle = document.createElement("button");
    toggle.className = "sw-done-head";
    toggle.innerHTML =
      `<svg class="sw-done-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>` +
      `<span class="sw-done-label">Done</span>` +
      `<span class="sw-done-count mono">${done.length}</span>`;
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const nowCollapsed = section.classList.toggle("is-collapsed");
      localStorage.setItem("tabbit-done-open", nowCollapsed ? "0" : "1");
    });

    const body = document.createElement("div");
    body.className = gridClass + " sw-done-body";
    done.forEach((tab) => body.appendChild(renderSwitcherTile(group, tab, compact)));

    section.append(toggle, body);
    wrap.appendChild(section);
  }

  return wrap;
}

/** How long a tile keeps its "Opened" confirmation, in ms. */
const OPENED_FLASH_MS = 1500;
/** The tile that was just opened, so a repaint can carry its flash on. @type {{tabId: string, at: number}|null} */
let justOpened = null;
/** @type {number|undefined} Timer that ends the flash. */
let openedTimer;

/**
 * A tile's meta line: the usual text, plus an "Opened" tag the flash swaps in
 * (CSS decides which one shows, so neither has to be rewritten).
 * @param {string} text The usual meta text.
 * @returns {string} The meta line's HTML.
 */
function metaHtml(text) {
  return `<span class="meta-text">${escapeHtml(text)}</span>` +
    `<span class="meta-opened" aria-hidden="true">↗ Opened</span>`;
}

/**
 * Record that a tab was just opened and arrange for the flash to end. The
 * flash outlives a repaint, so it is state rather than a class on one element.
 * @param {string} tabId The saved tab's id.
 * @returns {void}
 */
function markOpened(tabId) {
  const at = Date.now();
  justOpened = { tabId, at };
  clearTimeout(openedTimer);
  openedTimer = setTimeout(() => {
    if (justOpened?.at !== at) return;
    justOpened = null;
    document.querySelectorAll(".sw-tile.is-opened").forEach((t) => t.classList.remove("is-opened"));
  }, OPENED_FLASH_MS);
}

/**
 * Play the click confirmation on a live tile, restarting it if it is already
 * showing (opening the same tab twice in a row should answer twice).
 * @param {HTMLElement} tile The tile.
 * @returns {void}
 */
function flashOpened(tile) {
  tile.classList.remove("is-opened");
  tile.style.removeProperty("--opened-elapsed");
  void tile.offsetWidth;
  tile.classList.add("is-opened");
}

/**
 * Build one preview tile for a tab: favicon + host chip over a large preview,
 * with title and last-active metadata below. Clicking opens the tab.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {HTMLElement} The tile element.
 */
function renderSwitcherTile(group, tab, compact) {
  const tile = document.createElement("div");
  tile.className = "sw-tile" + (tab.done ? " done" : "");
  tile.title = tab.title;
  tile.dataset.tabId = tab.id;
  tile.style.setProperty("--group-color", GROUP_COLOR_HEX[group.color]);
  tile.addEventListener("click", () => {
    // Confirm at once; openSwitcherTab repaints the board after the save, and
    // the repaint picks the flash up where this left it.
    flashOpened(tile);
    openSwitcherTab(group, tab);
  });
  wireTileDrag(tile, group, tab);
  const recent = justOpened?.tabId === tab.id && Date.now() - justOpened.at < OPENED_FLASH_MS;
  if (recent) {
    tile.classList.add("is-opened");
    tile.style.setProperty("--opened-elapsed", `${-(Date.now() - justOpened.at)}ms`);
  }

  // Compact / minimal: a favicon + title row instead of an image thumbnail.
  if (compact) {
    tile.classList.add("sw-tile-compact");
    const active = tab.lastOpenedAt
      ? `Last active ${relativeTime(tab.lastOpenedAt)}`
      : `Saved ${relativeTime(tab.addedAt)}`;
    // A local file's source label is its file name, which is usually its title
    // too — printing both just stutters, so it is dropped when it adds nothing.
    const src = hostOf(tab.url);
    const metaLine = src && src !== tab.title ? `${src} · ${active}` : active;

    // Minimal hides the meta line (CSS) — put it in the tooltip so nothing is
    // actually lost, just off the screen.
    if (settings.previewStyle === "minimal") {
      tile.title = `${tab.title}\n${metaLine}`;
    }

    // Generic globe shown when a tab has no favicon (or it fails to load).
    const globeSvg = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>`;
    const fallback = () => {
      const span = document.createElement("span");
      span.className = "sw-tile-cfav sw-tile-cfav-fallback";
      span.innerHTML = globeSvg;
      return span;
    };
    let fav;
    if (tab.favIconUrl) {
      fav = document.createElement("img");
      fav.className = "sw-tile-cfav";
      fav.alt = "";
      fav.src = tab.favIconUrl;
      fav.addEventListener("error", () => fav.replaceWith(fallback()));
    } else {
      fav = fallback();
    }

    const info = document.createElement("div");
    info.className = "sw-tile-info";
    info.innerHTML =
      `<div class="sw-tile-title">${escapeHtml(tab.title)}</div>` +
      `<div class="sw-tile-meta">${metaHtml(metaLine)}</div>`;

    // A done checkbox so tabs are easy to tick off without opening the group.
    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "check sw-tile-check";
    check.checked = !!tab.done;
    check.title = tab.done ? "Mark not done" : "Mark done";
    check.addEventListener("click", (e) => e.stopPropagation());
    check.addEventListener("change", () => toggleTabDone(group, tab, check.checked));

    tile.append(check, fav, info);
    return tile;
  }

  const preview = document.createElement("div");
  preview.className = "sw-tile-preview";
  const chip = document.createElement("div");
  chip.className = "sw-tile-chip";
  chip.innerHTML =
    (tab.favIconUrl ? `<img src="${tab.favIconUrl}" alt="" onerror="this.remove()" />` : "") +
    `<span class="mono">${escapeHtml(hostOf(tab.url))}</span>`;
  const thumb = document.createElement("div");
  thumb.className = "sw-tile-thumb";
  loadThumb(thumb, tab);
  preview.append(thumb, chip);

  const info = document.createElement("div");
  info.className = "sw-tile-info";
  const active = tab.lastOpenedAt
    ? `Last active ${relativeTime(tab.lastOpenedAt)}`
    : `Saved ${relativeTime(tab.addedAt)}`;
  info.innerHTML =
    `<div class="sw-tile-title">${escapeHtml(tab.title)}</div>` +
    `<div class="sw-tile-meta">${metaHtml(active)}</div>`;

  tile.append(preview, info);
  return tile;
}

/**
 * Open a tab from the switcher, record the open, and repaint.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab to open.
 * @returns {Promise<void>}
 */
async function openSwitcherTab(group, tab) {
  await openTrackedTabs(group, [tab]);
  markOpened(tab.id);
  tab.lastOpenedAt = Date.now();
  group.lastOpenedAt = Date.now();
  await upsertGroup(group);
  rerender();
}

/**
 * Add the browser's currently active tab to a group, then persist and repaint.
 * No-op for tabs without a reopenable URL (e.g. chrome:// pages).
 * @param {import("../lib/models.js").TabGroup} group The target group.
 * @returns {Promise<void>}
 */
async function addCurrentTabToGroup(group) {
  // The panel belongs to one window; the popup to whichever was focused.
  const [active] = await chrome.tabs.query(
    SURFACE === "panel" ? { active: true, currentWindow: true } : { active: true, lastFocusedWindow: true }
  );
  if (!active || !isSaveableUrl(active.url)) return;
  const tab = createSavedTab({
    url: active.url,
    title: active.title || active.url,
    favIconUrl: active.favIconUrl || "",
  });
  tab.previewKey = previewKeyForUrl(active.url);
  group.tabs.push(tab);
  await upsertGroup(group);
  rerender();
}

// ============================================================
// Drag a tab or a group onto the drop bar
// ============================================================

/**
 * What's being dragged toward the drop bar, or null. `done` and `archived`
 * say how the bar labels its areas (Not done, Restore).
 * @typedef {{kind: "tab", groupId: string, tabId: string, done: boolean}|{kind: "group", groupId: string, archived: boolean}} DragItem
 */

/** @type {DragItem|null} */
let dragItem = null;
/** The area the item was dropped on, acted on once the drag has ended. */
let droppedOn = null;

/**
 * Whether a drop area can take what's being dragged: a tab can be ticked off
 * or removed, a group archived (or restored) or deleted.
 * @param {string} zone "done", "archive" or "delete".
 * @param {DragItem} item What's dragged.
 * @returns {boolean}
 */
function zoneTakes(zone, item) {
  if (zone === "delete") return true;
  return zone === "done" ? item.kind === "tab" : item.kind === "group";
}

/** Space between the drop bar and what's being dragged, and the window edge, in px. */
const DROP_GAP = 6;

/**
 * Start a drag: show the drop bar, labelled for what's dragged, right next to
 * it, so the drop is a short move rather than a trip to the window's far edge.
 * @param {DragItem} item What's dragged.
 * @param {HTMLElement} [from] The element being dragged.
 * @returns {void}
 */
function startDrag(item, from) {
  dragItem = item;
  const bar = document.getElementById("p-drop");
  bar.querySelectorAll(".drop-zone").forEach((z) => {
    // Only what applies is offered: a tab has no Archive, a group no Done.
    z.hidden = !zoneTakes(z.dataset.zone, item);
    z.classList.remove("is-drop-target");
    const label = z.querySelector(".drop-label");
    if (z.dataset.zone === "done") label.textContent = item.kind === "tab" && item.done ? "Not done" : "Done";
    if (z.dataset.zone === "archive") label.textContent = item.kind === "group" && item.archived ? "Restore" : "Archive";
  });
  bar.hidden = false;
  placeDropBar(bar, from);
}

/**
 * Put the drop bar just under the dragged element, its left edge lined up
 * with the element's, or just over it when there's no room below. It never
 * leaves the window. Without an element its place is left to the CSS (the side
 * panel docks it along the bottom).
 * @param {HTMLElement} bar The drop bar, already shown.
 * @param {HTMLElement} [from] The dragged element.
 * @returns {void}
 */
function placeDropBar(bar, from) {
  if (!from) { bar.style.top = ""; bar.style.left = ""; return; }
  const r = from.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = bar;
  let top = r.bottom + DROP_GAP;
  if (top + h > window.innerHeight - DROP_GAP) top = r.top - DROP_GAP - h;
  const left = Math.min(r.left, window.innerWidth - w - DROP_GAP);
  bar.style.top = `${Math.round(Math.max(DROP_GAP, top))}px`;
  bar.style.left = `${Math.round(Math.max(DROP_GAP, left))}px`;
}

/**
 * End a drag: hide the bar, and act on the area it was dropped on, if any.
 * Called on dragend, not on the drop: acting redraws the list, and a dragged
 * element removed mid-drag never gets its dragend.
 * @returns {void}
 */
function endDrag() {
  const item = dragItem;
  const zone = droppedOn;
  dragItem = null;
  droppedOn = null;
  const bar = document.getElementById("p-drop");
  bar.hidden = true;
  bar.querySelectorAll(".drop-zone").forEach((z) => z.classList.remove("is-drop-target"));
  if (item && zone) dropOn(zone, item);
}

/**
 * Make a popup tab tile draggable onto the drop bar.
 * @param {HTMLElement} tile The tile.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {void}
 */
function wireTileDrag(tile, group, tab) {
  tile.draggable = true;
  tile.addEventListener("dragstart", (e) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", tab.url);
    // Dimmed a tick later: dimming now would put the dim in the drag image.
    setTimeout(() => tile.classList.add("is-dragging"), 0);
    startDrag({ kind: "tab", groupId: group.id, tabId: tab.id, done: !!tab.done }, tile);
  });
  tile.addEventListener("dragend", () => {
    tile.classList.remove("is-dragging");
    endDrag();
  });
}

/**
 * Let the drop bar's areas take a drag, each only what it applies to, and
 * act on a drop the same way the matching menu entry does.
 * @returns {void}
 */
function wireDropBar() {
  document.querySelectorAll("#p-drop .drop-zone").forEach((zone) => {
    zone.addEventListener("dragover", (e) => {
      if (!dragItem) return;
      if (!zoneTakes(zone.dataset.zone, dragItem)) { e.dataTransfer.dropEffect = "none"; return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      zone.classList.add("is-drop-target");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-drop-target"));
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      if (dragItem && zoneTakes(zone.dataset.zone, dragItem)) droppedOn = zone.dataset.zone;
    });
  });
}

/**
 * Do what a drop on an area means.
 * @param {string} zone "done", "archive" or "delete".
 * @param {DragItem} item What was dropped.
 * @returns {Promise<void>}
 */
async function dropOn(zone, item) {
  if (item.kind === "tab") {
    if (zone === "done") await setDoneWithUndo(item.groupId, item.tabId);
    else await removeTabFromGroup(item.groupId, item.tabId);
    return;
  }
  const group = await getGroup(item.groupId);
  if (!group) return;
  if (zone === "delete") await runGroupAction(group, "delete");
  else await runGroupAction(group, group.archived ? "restore" : "archive");
}

/**
 * Remove a tab from its group, repaint, and offer an Undo that puts it back
 * where it was. The tab's preview stays pinned until the toast expires, so an
 * undo gets its thumbnail back.
 * @param {string} groupId The owning group's id.
 * @param {string} tabId The tab's id.
 * @returns {Promise<void>}
 */
async function removeTabFromGroup(groupId, tabId) {
  const group = await getGroup(groupId);
  const tab = group?.tabs.find((t) => t.id === tabId);
  if (!group || !tab) return;
  const index = group.tabs.indexOf(tab);
  group.tabs = group.tabs.filter((t) => t.id !== tabId);
  await upsertGroup(group);
  await rerender();
  showToast("Tab removed", {
    actionLabel: "Undo",
    onAction: async () => {
      const g = await getGroup(groupId);
      if (!g) return;
      g.tabs.splice(Math.min(index, g.tabs.length), 0, tab);
      await upsertGroup(g);
      await rerender();
    },
    onExpire: () => { if (tab.previewKey) unpinPreviews([tab.previewKey]); },
  });
}

// ---- Toast (transient confirmation + optional Undo) ----------------------------

/** Pending timeout id for the visible toast. */
let toastTimer = null;
/** Side-effect to commit when the current toast expires without being undone. */
let toastExpire = null;
/** Whether the page is closing. A notice cut short that way hasn't been read, so it shows again. */
let leaving = false;
/** Whether an auto-archive notice is held back until the current toast closes. */
let noticeWaiting = false;

/**
 * Run and clear any pending toast side-effect (the "commit" of a soft action).
 * @returns {Promise<void>|void} Whatever the side-effect returns, to wait on.
 */
function flushToastExpire() {
  if (!toastExpire) return;
  const fn = toastExpire;
  toastExpire = null;
  return fn();
}

/**
 * Show a transient toast with an optional Undo. Showing a new toast first
 * commits whatever the previous one was holding back.
 * @param {string} message The message.
 * @param {{actionLabel?: string, onAction?: () => void, onExpire?: () => void, duration?: number}} [opts] Options.
 * @returns {void}
 */
function showToast(message, { actionLabel, onAction, onExpire = null, duration = 6000 } = {}) {
  flushToastExpire();
  const el = document.getElementById("p-toast");
  el.innerHTML = "";
  const msg = document.createElement("span");
  msg.className = "toast-msg";
  msg.textContent = message;
  msg.title = message; // a long group name gets cut off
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
  const el = document.getElementById("p-toast");
  if (el.hidden) return false;
  clearTimeout(toastTimer);
  el.hidden = true;
  const committed = flushToastExpire();
  // After the commit: closing the notice itself must mark it read first.
  if (noticeWaiting) Promise.resolve(committed).then(announceAutoArchived);
  return true;
}

/**
 * Toggle a tab's done state from a compact preview row, persist, and repaint.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @param {boolean} done The new done state.
 * @returns {Promise<void>}
 */
async function toggleTabDone(group, tab, done) {
  tab.done = done;
  await upsertGroup(group);
  rerender();
}

/** The follow-navigation icon: a route from one point to another. */
const FOLLOW_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>`;

/**
 * The follow toggle's tooltip: what it is set to, and what flipping it does.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {string} The tooltip.
 */
function followTitle(group) {
  return group.followNavigation
    ? "Following navigation: saved links move with you as you browse on the same site. Click to stop."
    : "Follow navigation: browse on from a reopened tab and its saved link moves with you (same site only, always revertible).";
}

/**
 * Turn following on or off for a group, at once — no form to save. Written
 * through updateGroup, because the worker may be mid-write on this group for a
 * followed page change, and a stale copy written back would undo it. Asking
 * for the state it's already in does nothing.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {boolean} on Whether it should follow navigation.
 * @returns {Promise<void>}
 */
async function setFollowing(group, on) {
  const set = (value) => updateGroup(group.id, (g) => {
    if (!!g.followNavigation === value) return false;
    g.followNavigation = value;
  });
  if (!(await set(on))) { rerender(); return; }
  // Tabs already open were never linked to the group, so following starts
  // with the next one opened from here.
  showToast(on
    ? `"${group.name}" follows navigation from the next time you open a tab from it`
    : `"${group.name}" no longer follows navigation`, {
    actionLabel: "Undo",
    onAction: async () => { await set(!on); rerender(); },
  });
  rerender();
}

/**
 * Load a tab's cached thumbnail into a container, falling back to its favicon.
 * @param {HTMLElement} container The element to fill with an <img>.
 * @param {import("../lib/models.js").SavedTab|chrome.tabs.Tab} tab The tab.
 * @param {(bytes: number) => void} [onSize] Called with the blob size if a thumbnail loads.
 * @returns {Promise<void>}
 */
async function loadThumb(container, tab, onSize) {
  const key = tab.previewKey ?? previewKeyForUrl(tab.url);
  try {
    const blob = await getPreview(key);
    if (blob) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.src = URL.createObjectURL(blob);
      container.appendChild(img);
      if (onSize) onSize(blob.size);
      return;
    }
  } catch {
    // fall through to favicon
  }
  if (tab.favIconUrl) {
    const img = document.createElement("img");
    img.className = "favicon";
    img.src = tab.favIconUrl;
    img.onerror = () => img.remove();
    container.appendChild(img);
  }
}

// ============================================================
// Helpers
// ============================================================

/**
 * Repaint the main view from storage.
 * @returns {Promise<void>}
 */
async function rerender() {
  await renderMain();
}

/**
 * Briefly show a validation message on the save button, then restore it.
 * @param {string} message The message to flash.
 * @returns {void}
 */
function flash(message) {
  const btn = document.getElementById("create-btn");
  const original = btn.textContent;
  btn.textContent = message;
  btn.disabled = true;
  setTimeout(() => {
    btn.textContent = original;
    btn.disabled = false;
  }, 1600);
}

document.addEventListener("DOMContentLoaded", init);
