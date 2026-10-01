/**
 * @file The popup shown when the toolbar icon is clicked. One view: a row of
 * group chips over the selected group's tabs, plus the create-group form.
 * Working through a group in depth is the detail page's job (see modal/modal.js),
 * reached from "Expand view".
 * @module popup/popup
 */

import { GROUP_COLORS, GROUP_COLOR_HEX, MODES } from "../config/constants.js";
import {
  getGroups, upsertGroup, getSettings, updateSettings,
} from "../lib/storage.js";
import { createTabGroup, createSavedTab } from "../lib/models.js";
import {
  getPreview,
  previewKeyForUrl,
  pinPreviews,
} from "../lib/previews.js";
import { openTrackedTabs } from "../lib/tracking.js";
import { formatDate, relativeTime, hostOf, escapeHtml, isSaveableUrl } from "../lib/format.js";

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

/** How long the "close these tabs" confirm stays armed, in ms. */
const CONFIRM_WINDOW = 3000;

/**
 * Whether the current form's tab selection was made by "Save window" rather
 * than ticked by hand. Saving closes every selected tab, so a selection the
 * user did not assemble themselves gets a confirm step before it does.
 */
let windowPreselected = false;
/** Whether the create button is armed for its confirm click. */
let createArmed = false;
/** @type {number|undefined} Timer that disarms the create button. */
let createArmTimer;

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

/** Ids of groups collapsed in list view, so long lists stay scannable. */
const collapsedGroups = new Set(
  JSON.parse(localStorage.getItem("tabbit-collapsed-groups") || "[]")
);

/**
 * Entry point: load settings, wire controls, and render.
 * @returns {Promise<void>}
 */
async function init() {
  settings = await getSettings();
  form.mode = settings.defaultMode;
  viewMode = settings.popupLayout === "switcher" ? "switcher" : "list";

  wireStaticControls();
  applyViewMode();
  await renderMain();
}

/** Labels for the header button, so the current view reads without opening it. */
const DENSITY_LABELS = { thumb: "Thumbnails", compact: "Compact", minimal: "Minimal" };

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

  document.getElementById("view-btn-label").textContent =
    `${list ? "List" : "Switcher"} · ${DENSITY_LABELS[settings.previewStyle] ?? "Compact"}`;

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
  const pop = document.getElementById("view-pop");
  const open = show ?? pop.hidden;
  pop.hidden = !open;
  document.getElementById("view-btn").setAttribute("aria-expanded", String(open));
  reserveRoomFor(open ? pop : null);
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
 * Reopen every tab in a group (the group itself is kept). Triggered from the
 * card's "open all" icon button; the modal has its own open-all flow.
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
  document.getElementById("save-window-btn").addEventListener("click", () => openCreateView({ preselectAll: true }));
  document.getElementById("empty-new-btn").addEventListener("click", () => openCreateView());
  document.getElementById("back-btn").addEventListener("click", showMainView);
  document.getElementById("cancel-btn").addEventListener("click", showMainView);
  document.getElementById("create-btn").addEventListener("click", onCreate);
  document.getElementById("f-tabs-all").addEventListener("click", toggleSelectAll);
  document.getElementById("f-count-dec").addEventListener("click", () => stepCount(-1));
  document.getElementById("f-count-inc").addEventListener("click", () => stepCount(1));

  document.getElementById("settings-btn").addEventListener("click", () => chrome.runtime.openOptionsPage());

  document.getElementById("archived-toggle").addEventListener("click", () => {
    archivedExpanded = !archivedExpanded;
    renderMain();
  });

  document.getElementById("view-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleViewPop();
  });
  document.getElementById("view-pop").addEventListener("click", (e) => e.stopPropagation());
  document.querySelectorAll(".view-opt[data-layout]").forEach((b) => {
    b.addEventListener("click", () => { setViewMode(b.dataset.layout); toggleViewPop(false); });
  });
  document.querySelectorAll(".view-opt[data-density]").forEach((b) => {
    b.addEventListener("click", () => { setDensity(b.dataset.density); toggleViewPop(false); });
  });
  document.addEventListener("click", () => toggleViewPop(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") toggleViewPop(false);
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
  window.close();
}

// ============================================================
// View switching
// ============================================================

/**
 * Show the main view and hide the create form.
 * @returns {void}
 */
function showMainView() {
  // Leaving the form abandons any pending confirm, so it can't still be armed
  // when the form is next opened for a different selection.
  disarmCreate();
  windowPreselected = false;
  document.getElementById("view-create").hidden = true;
  document.getElementById("view-main").hidden = false;
}

/**
 * Reset the create form to defaults, build its dynamic controls, and show it.
 * @param {{preselectAll?: boolean}} [opts] When `preselectAll` is set, every
 *   current-window tab is pre-checked and the name is seeded — the "Save
 *   window" quick action.
 * @returns {Promise<void>}
 */
async function openCreateView({ preselectAll = false } = {}) {
  form.color = GROUP_COLORS[0].key;
  form.mode = settings.defaultMode;
  windowPreselected = preselectAll;
  disarmCreate();

  document.getElementById("f-name").value = preselectAll ? defaultWindowName() : "";
  document.getElementById("f-deadline").value = "";
  // Clamped on the way in: the default comes from options, which is a separate
  // surface and may hold a value from before these bounds existed.
  document.getElementById("f-count").value =
    String(Math.max(COUNT_MIN, Math.min(COUNT_MAX, settings.defaultReminderCount)));
  syncCountStepper();
  document.getElementById("f-follow").checked = false;

  buildSwatches();
  buildModeToggle();
  await buildTabPicker();
  if (preselectAll) {
    document.querySelectorAll("#f-tabs input[type=checkbox]").forEach((cb) => { cb.checked = true; });
    updateTabCountLabel();
  }

  document.getElementById("view-main").hidden = true;
  document.getElementById("view-create").hidden = false;
  document.getElementById("f-name").focus();
  document.getElementById("f-name").select();
}

/**
 * A friendly default name for a saved window, like "Window · Apr 1".
 * @returns {string}
 */
function defaultWindowName() {
  return `Window · ${formatDate(Date.now())}`;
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
    el.title = c.key;
    el.setAttribute("aria-label", `${c.key} group color`);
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
  // offering them would save a row that can never be restored — and "Save
  // window" would close the tab to do it.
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

  // Changing the selection invalidates a pending confirm — the button would
  // otherwise be armed for a count the user has since changed.
  disarmCreate();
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
  if (createArmed) return;
  const n = document.querySelectorAll("#f-tabs input:checked").length;
  btn.textContent = n === 0 ? "Save group" : `Save & close ${n} tab${n === 1 ? "" : "s"}`;
}

/**
 * Reset the create button out of its armed state.
 * @returns {void}
 */
function disarmCreate() {
  clearTimeout(createArmTimer);
  createArmed = false;
  document.getElementById("create-btn").classList.remove("is-armed");
}

/**
 * Tick or untick every tab in the picker.
 * @returns {void}
 */
function toggleSelectAll() {
  const boxes = [...document.querySelectorAll("#f-tabs input[type=checkbox]")];
  const selectAll = boxes.some((cb) => !cb.checked);
  boxes.forEach((cb) => { cb.checked = selectAll; });
  // A hand-cleared selection is the user's own, so it no longer needs the
  // "you didn't pick these" confirm.
  if (!selectAll) windowPreselected = false;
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

  // "Save window" ticks every tab for you, so the first click on a selection
  // the user never assembled arms the button instead of closing the window.
  // A hand-picked selection is already deliberate — each box was a decision —
  // and the button label states the count either way.
  if (windowPreselected && !createArmed) {
    const btn = document.getElementById("create-btn");
    createArmed = true;
    btn.textContent = `Close ${checked.length} tab${checked.length === 1 ? "" : "s"} & save?`;
    btn.classList.add("is-armed");
    createArmTimer = setTimeout(() => {
      disarmCreate();
      syncCreateButton();
    }, CONFIRM_WINDOW);
    return;
  }
  disarmCreate();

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

  const shown = sortGroups(
    activeTagFilter ? active.filter((g) => g.tags.includes(activeTagFilter)) : active
  );
  document.getElementById("sw-empty").hidden = groups.length > 0;

  if (viewMode === "list") renderGroupList(shown);
  else renderSwitcher(shown, archived);
}

/**
 * List layout: every group as a card holding all of its tabs as dense rows, so
 * a tab can be found and opened without drilling into the detail page. Cards
 * collapse individually when a group gets long.
 * @param {import("../lib/models.js").TabGroup[]} shown The groups to list.
 * @returns {void}
 */
function renderGroupList(shown) {
  const wrap = document.getElementById("groups");
  wrap.innerHTML = "";
  for (const group of shown) wrap.appendChild(renderGroupCard(group));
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

  // Trailing "+" chip: create a new group without leaving the view.
  const add = document.createElement("button");
  add.className = "sw-chip sw-chip-add";
  add.title = "New group";
  add.setAttribute("aria-label", "New group");
  add.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
  add.addEventListener("click", () => openCreateView());
  chips.appendChild(add);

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
  const icon = (title, svg, onClick, extraClass = "") => {
    const b = document.createElement("button");
    b.className = `icon-btn${extraClass}`;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = svg;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  };

  const out = [];

  out.push(icon(
    "Add current tab to this group",
    `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>`,
    () => addCurrentTabToGroup(group)
  ));

  // Pinning sorts a group to the top of the active list, which an archived
  // group is not in — so the control has nothing to do there.
  if (!group.archived) {
    out.push(icon(
      group.pinned ? "Unpin" : "Pin",
      `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M5 9l7-7 7 7-3 3v4H8v-4z"/></svg>`,
      async () => { group.pinned = !group.pinned; await upsertGroup(group); rerender(); },
      group.pinned ? " is-active" : ""
    ));
  }

  out.push(group.archived
    ? icon(
      "Restore from archive",
      `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8"/></svg>`,
      () => setArchived(group, false)
    )
    : icon(
      "Archive group",
      `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>`,
      () => setArchived(group, true)
    ));

  out.push(icon(
    "Open all tabs",
    `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/></svg>`,
    () => openAllTabs(group)
  ));

  const expandSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/></svg>`;
  const expand = icon("Expand view", expandSvg, () => openGroupDetail(group.id));
  if (labelledExpand) {
    expand.className = "sw-expand";
    expand.innerHTML = `${expandSvg}<span>Expand view</span>`;
  }
  out.push(expand);

  return out;
}

/**
 * Build one group card for list view: an identity row with its controls, then
 * every tab as a dense favicon + title row. Clicking a tab opens it; clicking
 * the name opens the detail page. Collapsing hides just the tabs.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {{archived?: boolean}} [opts] Archived cards swap pin/archive for restore.
 * @returns {HTMLElement} The card element.
 */
function renderGroupCard(group, { archived = false } = {}) {
  const collapsed = collapsedGroups.has(group.id);
  const card = document.createElement("div");
  card.className = "group" + (archived ? " is-archived" : "") + (collapsed ? "" : " is-open");

  const deadline = formatDeadline(group.deadline);
  const doneCount = group.tabs.filter((t) => t.done).length;
  const tagsHtml = group.tags.length
    ? `<span class="group-tags">${group.tags.map((t) => `<span class="group-tag">${escapeHtml(t)}</span>`).join("")}</span>`
    : "";

  const top = document.createElement("div");
  top.className = "group-top";
  top.innerHTML = `
    <div class="group-id">
      <span class="group-color" style="background:${GROUP_COLOR_HEX[group.color]}"></span>
      <span class="group-name" title="Open the detail page">${escapeHtml(group.name)}</span>
      <span class="group-badge mono">${doneCount}/${group.tabs.length}</span>
      ${tagsHtml}
    </div>
    <div class="group-right">
      <span class="group-deadline mono ${deadline.tone}">${deadline.label}</span>
    </div>
  `;
  top.querySelector(".group-name").addEventListener("click", () => openGroupDetail(group.id));

  const right = top.querySelector(".group-right");

  // Hover furniture. Five icons on every card, times every group, is a wall of
  // buttons nobody reads — the same problem the board's columns have. They keep
  // their width at rest so revealing them never shifts the deadline sideways;
  // what hovering buys is quiet, not space.
  const actions = document.createElement("div");
  actions.className = "group-actions";
  actions.append(...groupActionButtons(group));
  right.appendChild(actions);

  const caret = document.createElement("button");
  caret.className = "caret icon-btn";
  caret.title = collapsed ? "Show tabs" : "Hide tabs";
  caret.setAttribute("aria-expanded", String(!collapsed));
  caret.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
  caret.addEventListener("click", () => toggleGroupCollapsed(group.id));
  right.appendChild(caret);

  card.appendChild(top);
  if (!collapsed) card.appendChild(buildTabTiles(group, tileGridClass(), "group-tablist"));
  return card;
}

/**
 * Collapse or expand one group's tab list, remembering the choice.
 * @param {string} groupId The group id.
 * @returns {void}
 */
function toggleGroupCollapsed(groupId) {
  if (collapsedGroups.has(groupId)) collapsedGroups.delete(groupId);
  else collapsedGroups.add(groupId);
  localStorage.setItem("tabbit-collapsed-groups", JSON.stringify([...collapsedGroups]));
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

  if (archived.length === 0) {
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
    sorted.forEach((g) => body.appendChild(renderGroupCard(g, { archived: true })));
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
  const deadline = formatDeadline(group.deadline);

  const head = document.createElement("div");
  head.className = "sw-head";
  const deadlineMeta = group.deadline
    ? `<span class="sw-head-sep">·</span><span class="group-deadline mono ${deadline.tone}">${deadline.label}</span>`
    : "";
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
        ${deadlineMeta}
      </div>
    </div>
  `;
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
  tile.addEventListener("click", () => openSwitcherTab(group, tab));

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
      `<div class="sw-tile-meta">${escapeHtml(metaLine)}</div>`;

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
    `<div class="sw-tile-meta">${active}</div>`;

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
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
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

/**
 * Archive or restore a group. Archiving clears its pending reminders; restoring
 * reschedules them when the deadline is still in the future.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @param {boolean} archived The new archived state.
 * @returns {Promise<void>}
 */
async function setArchived(group, archived) {
  group.archived = archived;
  group.archivedAt = archived ? Date.now() : null;
  if (archived) group.pinned = false;
  await upsertGroup(group);

  if (archived) {
    await chrome.runtime.sendMessage({ type: "CLEAR_REMINDERS", groupId: group.id });
  } else if (group.deadline && group.deadline > Date.now() && group.reminderCount > 0) {
    await chrome.runtime.sendMessage({ type: "SCHEDULE_REMINDERS", group });
  }
  if (archived) archivedExpanded = true;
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
 * Format the time remaining until a deadline, with a CSS tone class.
 * @param {number|null} deadline Epoch ms of the deadline, or null.
 * @returns {{label: string, tone: string}} The display label and a `tone-*` class.
 */
function formatDeadline(deadline) {
  if (!deadline) return { label: "No deadline", tone: "tone-muted" };
  const ms = deadline - Date.now();
  if (ms <= 0) return { label: "Overdue", tone: "tone-danger" };

  const mins = Math.floor(ms / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);

  let label;
  if (days >= 1) label = `${days}d ${hours % 24}h left`;
  else if (hours >= 1) label = `${hours}h ${mins % 60}m left`;
  else label = `${mins}m left`;

  const tone = hours < 24 ? "tone-warning" : "tone-success";
  return { label, tone };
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