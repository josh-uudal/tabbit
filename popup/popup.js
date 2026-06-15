/**
 * @file The popup shown when the toolbar icon is clicked. Renders the saved
 * group list and the create-group form; clicking a group hands off to the
 * group-detail page (see modal/modal.js) via the service worker.
 * @module popup/popup
 */

import { GROUP_COLORS, GROUP_COLOR_HEX, MODES, PREVIEW_STYLES } from "../config/constants.js";
import {
  getGroups, upsertGroup, getSettings, updateSettings,
} from "../lib/storage.js";
import { createTabGroup, createSavedTab } from "../lib/models.js";
import {
  getTotalCacheBytes,
  getPreview,
  previewKeyForUrl,
  pinPreviews,
  formatBytes,
} from "../lib/previews.js";
import { formatDate, relativeTime, hostOf, escapeHtml } from "../lib/format.js";

/**
 * Transient create-form state, rebuilt each time the form opens.
 * @type {{color: string, mode: string, openTabs: chrome.tabs.Tab[]}}
 */
const form = {
  color: GROUP_COLORS[0].key,
  mode: MODES.consistency.key,
  openTabs: [],
};

/** @type {import("../lib/models.js").Settings} Loaded once on open. */
let settings;

/** Active tag filter for the group list, or null for "all". */
let activeTagFilter = null;
/** Whether the archived section is expanded. */
let archivedExpanded = false;
/** Popup layout: "list" (vertical) or "switcher" (horizontal chips + grid). */
let viewMode = localStorage.getItem("tabbit-popup-mode") === "list" ? "list" : "switcher";
/** The group shown in switcher mode. */
let switcherGroupId = null;

// Widen the popup before first paint when restoring switcher mode.
if (viewMode === "switcher") document.documentElement.classList.add("mode-switcher");

/**
 * Entry point: load settings, wire controls, and render the initial list.
 * @returns {Promise<void>}
 */
async function init() {
  settings = await getSettings();
  form.mode = settings.defaultMode;

  wireStaticControls();
  applyViewMode();
  await refreshCacheTotal();
  await renderActiveView();
}

/**
 * Render whichever view matches the current mode.
 * @returns {Promise<void>}
 */
async function renderActiveView() {
  if (viewMode === "switcher") await renderSwitcher();
  else await renderGroups();
}

/**
 * Switch popup layout, persist it, and re-render.
 * @param {"list"|"switcher"} mode The mode to switch to.
 * @returns {Promise<void>}
 */
async function setViewMode(mode) {
  if (mode === viewMode) return;
  viewMode = mode;
  localStorage.setItem("tabbit-popup-mode", mode);
  applyViewMode();
  await renderActiveView();
}

/**
 * Reflect the current mode in the toggle buttons, popup width, and which view
 * is visible (unless the create form is open).
 * @returns {void}
 */
function applyViewMode() {
  document.documentElement.classList.toggle("mode-switcher", viewMode === "switcher");
  document.getElementById("mode-list").classList.toggle("is-active", viewMode === "list");
  document.getElementById("mode-switcher").classList.toggle("is-active", viewMode === "switcher");
  if (document.getElementById("view-create").hidden) {
    document.getElementById("view-list").hidden = viewMode !== "list";
    document.getElementById("view-switcher").hidden = viewMode !== "switcher";
  }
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
  for (const tab of group.tabs) {
    chrome.tabs.create({ url: tab.url, active: false });
    tab.lastOpenedAt = now;
  }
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
  document.getElementById("save-window-btn").addEventListener("click", () => openCreateView({ preselectAll: true }));
  document.getElementById("back-btn").addEventListener("click", showListView);
  document.getElementById("cancel-btn").addEventListener("click", showListView);
  document.getElementById("create-btn").addEventListener("click", onCreate);

  document.getElementById("settings-btn").addEventListener("click", () => chrome.runtime.openOptionsPage());

  document.getElementById("archived-toggle").addEventListener("click", () => {
    archivedExpanded = !archivedExpanded;
    renderGroups();
  });

  document.getElementById("mode-list").addEventListener("click", () => setViewMode("list"));
  document.getElementById("mode-switcher").addEventListener("click", () => setViewMode("switcher"));

  document.getElementById("compact-btn").addEventListener("click", cyclePreviewStyle);
  applyPreviewToggle();
}

/** Tooltip text shown for each preview style. */
const PREVIEW_STYLE_LABELS = {
  thumb: "Previews: thumbnails (click for compact)",
  compact: "Previews: compact (click for minimal)",
  minimal: "Previews: minimal (click for thumbnails)",
};

/**
 * Reflect the current preview style on its header toggle button.
 * @returns {void}
 */
function applyPreviewToggle() {
  const btn = document.getElementById("compact-btn");
  const style = settings.previewStyle;
  btn.classList.toggle("is-active", style !== "thumb");
  btn.dataset.style = style;
  btn.title = PREVIEW_STYLE_LABELS[style] ?? PREVIEW_STYLE_LABELS.thumb;
}

/**
 * Advance the preview style to the next option (thumb → compact → minimal →
 * thumb), persist it, and repaint.
 * @returns {Promise<void>}
 */
async function cyclePreviewStyle() {
  const i = PREVIEW_STYLES.indexOf(settings.previewStyle);
  const next = PREVIEW_STYLES[(i + 1) % PREVIEW_STYLES.length];
  settings = await updateSettings({ previewStyle: next });
  applyPreviewToggle();
  await renderActiveView();
}

// ============================================================
// Export / import
// ============================================================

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
 * Show the group list and hide the create form.
 * @returns {void}
 */
function showListView() {
  document.getElementById("view-create").hidden = true;
  applyViewMode();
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

  document.getElementById("f-name").value = preselectAll ? defaultWindowName() : "";
  document.getElementById("f-deadline").value = "";
  document.getElementById("f-count").value = String(settings.defaultReminderCount);

  buildSwatches();
  buildModeToggle();
  await buildTabPicker();
  if (preselectAll) {
    document.querySelectorAll("#f-tabs input[type=checkbox]").forEach((cb) => { cb.checked = true; });
    updateTabCountLabel();
  }

  document.getElementById("view-list").hidden = true;
  document.getElementById("view-switcher").hidden = true;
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
    const el = document.createElement("div");
    el.className = "swatch" + (c.key === form.color ? " is-active" : "");
    el.style.background = c.hex;
    el.title = c.key;
    el.addEventListener("click", () => {
      form.color = c.key;
      wrap.querySelectorAll(".swatch").forEach((s) => s.classList.remove("is-active"));
      el.classList.add("is-active");
    });
    wrap.appendChild(el);
  });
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
  form.openTabs = tabs.filter((t) => t.url && !t.url.startsWith("chrome-extension://"));

  const list = document.getElementById("f-tabs");
  list.innerHTML = "";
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
  const n = document.querySelectorAll("#f-tabs input:checked").length;
  document.getElementById("tab-count-label").textContent = n ? `(${n} selected)` : "";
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
  const reminderCount = Number(document.getElementById("f-count").value) || 0;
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
  });

  // Keep these tabs' previews from being evicted, then close the tabs.
  await pinPreviews(savedTabs.map((t) => t.previewKey));
  await chrome.tabs.remove(tabIds);

  await upsertGroup(group);

  if (group.deadline && reminderCount > 0) {
    await chrome.runtime.sendMessage({ type: "SCHEDULE_REMINDERS", group });
  }

  switcherGroupId = group.id;
  showListView();
  await refreshCacheTotal();
  await renderActiveView();
}

// ============================================================
// Render the group list
// ============================================================

/**
 * Render every stored group (pinned first, then most-recently-opened), or the
 * empty state if there are none.
 * @returns {Promise<void>}
 */
async function renderGroups() {
  const groups = await getGroups();
  const active = groups.filter((g) => !g.archived);
  const archived = groups.filter((g) => g.archived);

  // Drop a stale tag filter if nothing carries that tag anymore.
  if (activeTagFilter && !active.some((g) => g.tags.includes(activeTagFilter))) {
    activeTagFilter = null;
  }

  renderTagFilter(active);

  const wrap = document.getElementById("groups");
  const empty = document.getElementById("empty-list");
  wrap.innerHTML = "";

  const shown = activeTagFilter
    ? active.filter((g) => g.tags.includes(activeTagFilter))
    : active;

  empty.hidden = groups.length > 0;
  for (const group of sortGroups(shown)) {
    wrap.appendChild(renderGroupCard(group));
  }

  renderArchived(archived);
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
      renderGroups();
    });
    return chip;
  };
  row.appendChild(makeChip("All", null));
  tags.forEach((t) => row.appendChild(makeChip(t, t)));
}

/**
 * Render the collapsible archived section, or hide it when nothing is archived.
 * @param {import("../lib/models.js").TabGroup[]} archived The archived groups.
 * @returns {void}
 */
function renderArchived(archived) {
  const section = document.getElementById("archived-section");
  const toggle = document.getElementById("archived-toggle");
  const list = document.getElementById("archived-groups");

  if (archived.length === 0) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  document.getElementById("archived-count").textContent = String(archived.length);
  toggle.setAttribute("aria-expanded", String(archivedExpanded));
  toggle.classList.toggle("is-open", archivedExpanded);
  list.hidden = !archivedExpanded;

  list.innerHTML = "";
  if (archivedExpanded) {
    for (const group of sortGroups(archived)) {
      list.appendChild(renderGroupCard(group, { archived: true }));
    }
  }
}

// ============================================================
// Switcher view — horizontal group chips + preview grid
// ============================================================

/**
 * Render the switcher view: a row of group chips and a preview grid for the
 * selected group. Archived groups are excluded.
 * @returns {Promise<void>}
 */
async function renderSwitcher() {
  const groups = (await getGroups()).filter((g) => !g.archived);
  const chips = document.getElementById("sw-chips");
  const panel = document.getElementById("sw-panel");
  const empty = document.getElementById("sw-empty");

  if (groups.length === 0) {
    chips.innerHTML = "";
    panel.innerHTML = "";
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const sorted = sortGroups(groups);
  if (!sorted.some((g) => g.id === switcherGroupId)) switcherGroupId = sorted[0].id;

  chips.innerHTML = "";
  sorted.forEach((g) => {
    const active = g.id === switcherGroupId;
    const chip = document.createElement("button");
    chip.className = "sw-chip" + (active ? " is-active" : "");
    chip.innerHTML =
      `<span class="sw-chip-dot" style="background:${GROUP_COLOR_HEX[g.color]}"></span>` +
      `<span class="sw-chip-name">${escapeHtml(g.name)}</span>` +
      `<svg class="sw-chip-caret" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${active ? "M18 15l-6-6-6 6" : "M6 9l6 6 6-6"}"/></svg>`;
    chip.addEventListener("click", () => { switcherGroupId = g.id; renderSwitcher(); });
    chips.appendChild(chip);
  });

  // Trailing "+" chip: create a new group without leaving the switcher.
  const add = document.createElement("button");
  add.className = "sw-chip sw-chip-add";
  add.title = "New group";
  add.setAttribute("aria-label", "New group");
  add.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
  add.addEventListener("click", () => openCreateView());
  chips.appendChild(add);

  renderSwitcherPanel(panel, sorted.find((g) => g.id === switcherGroupId));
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
  const actions = document.createElement("div");
  actions.className = "sw-head-actions";

  // Add the browser's current tab straight into this group.
  const addCurrent = document.createElement("button");
  addCurrent.className = "icon-btn";
  addCurrent.title = "Add current tab to this group";
  addCurrent.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>`;
  addCurrent.addEventListener("click", () => addCurrentTabToGroup(group));

  // Pin / archive mirror the list-view card controls.
  const pin = document.createElement("button");
  pin.className = "icon-btn" + (group.pinned ? " active" : "");
  pin.title = group.pinned ? "Unpin" : "Pin";
  pin.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M5 9l7-7 7 7-3 3v4H8v-4z"/></svg>`;
  pin.addEventListener("click", async () => {
    group.pinned = !group.pinned;
    await upsertGroup(group);
    rerender();
  });

  const archive = document.createElement("button");
  archive.className = "icon-btn";
  archive.title = "Archive group";
  archive.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>`;
  archive.addEventListener("click", () => setArchived(group, true));

  const expand = document.createElement("button");
  expand.className = "sw-expand";
  expand.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/></svg><span>Expand view</span>`;
  expand.addEventListener("click", () => openGroupDetail(group.id));

  actions.append(addCurrent, pin, archive, expand);
  head.appendChild(actions);
  panel.appendChild(head);

  panel.appendChild(buildTabTiles(group, tileGridClass()));
}

/**
 * The grid class string for the current preview style.
 * @returns {string}
 */
function tileGridClass() {
  return "sw-tiles" +
    (settings.previewStyle !== "thumb" ? " is-compact" : "") +
    (settings.previewStyle === "minimal" ? " is-minimal" : "");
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

  const active = group.tabs.filter((t) => !t.done);
  const done = group.tabs.filter((t) => t.done);

  const grid = document.createElement("div");
  grid.className = gridClass;
  if (group.tabs.length === 0) {
    grid.innerHTML = `<div class="sw-tiles-empty">No tabs in this group.</div>`;
  } else if (active.length === 0) {
    grid.innerHTML = `<div class="sw-tiles-empty">All tabs done.</div>`;
  } else {
    active.forEach((tab) => grid.appendChild(renderSwitcherTile(group, tab)));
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
    done.forEach((tab) => body.appendChild(renderSwitcherTile(group, tab)));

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
function renderSwitcherTile(group, tab) {
  const tile = document.createElement("div");
  tile.className = "sw-tile" + (tab.done ? " done" : "");
  tile.title = tab.title;
  // Stop propagation so a row works when nested inside a clickable group card.
  tile.addEventListener("click", (e) => { e.stopPropagation(); openSwitcherTab(group, tab); });

  // Compact / minimal modes: a favicon + title row, no image thumbnail. In
  // minimal the meta line is hidden and instead surfaced in the row's tooltip.
  if (settings.previewStyle !== "thumb") {
    tile.classList.add("sw-tile-compact");
    const active = tab.lastOpenedAt
      ? `Last active ${relativeTime(tab.lastOpenedAt)}`
      : `Saved ${relativeTime(tab.addedAt)}`;
    if (settings.previewStyle === "minimal") {
      tile.title = `${tab.title}\n${hostOf(tab.url)} · ${active}`;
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
      `<div class="sw-tile-meta">${escapeHtml(hostOf(tab.url))} · ${active}</div>`;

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
  chrome.tabs.create({ url: tab.url, active: false });
  tab.lastOpenedAt = Date.now();
  group.lastOpenedAt = Date.now();
  await upsertGroup(group);
  rerender();
}

/**
 * Add the browser's currently active tab to a group, then persist and repaint.
 * No-op for tabs without a normal URL (e.g. chrome:// pages).
 * @param {import("../lib/models.js").TabGroup} group The target group.
 * @returns {Promise<void>}
 */
async function addCurrentTabToGroup(group) {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active || !active.url || !/^https?:/.test(active.url)) return;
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
 * Build the card element for one group: a clickable header that toggles an
 * expandable detail panel listing the group's tabs. The header also carries
 * pin and open-all controls and a done-progress count.
 * @param {import("../lib/models.js").TabGroup} group The group to render.
 * @returns {HTMLElement} The card element.
 */
function renderGroupCard(group, { archived = false } = {}) {
  const card = document.createElement("div");
  card.className = "group" + (archived ? " is-archived" : "");

  const deadline = formatDeadline(group.deadline);
  const doneCount = group.tabs.filter((t) => t.done).length;
  const tagsHtml = group.tags.length
    ? `<span class="group-tags">${group.tags.map((t) => `<span class="group-tag">${escapeHtml(t)}</span>`).join("")}</span>`
    : "";

  const header = document.createElement("div");
  header.className = "group-header";
  header.innerHTML = `
    <div class="group-top">
      <div class="group-id">
        <span class="group-color" style="background:${GROUP_COLOR_HEX[group.color]}"></span>
        <span class="group-name">${escapeHtml(group.name)}</span>
        <span class="group-badge mono">${group.tabs.length} tabs</span>
      </div>
      <div class="group-right">
        <span class="group-deadline mono ${deadline.tone}">${deadline.label}</span>
      </div>
    </div>
    <div class="group-meta">
      <span class="mono">Created ${formatDate(group.createdAt)}</span>
      ${group.deadline ? `<span>·</span><span class="mono">Due ${formatDate(group.deadline)}</span>` : ""}
      <span>·</span><span class="group-progress mono">${doneCount} / ${group.tabs.length} done</span>
      ${tagsHtml}
    </div>
  `;

  // Controls live in the header. Each stops propagation so it doesn't open the
  // modal. Archived cards swap pin/archive for a single restore button.
  const right = header.querySelector(".group-right");

  const openAll = document.createElement("button");
  openAll.className = "icon-btn";
  openAll.title = "Open all tabs";
  openAll.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/></svg>`;
  openAll.addEventListener("click", (e) => { e.stopPropagation(); openAllTabs(group); });

  if (archived) {
    const restore = document.createElement("button");
    restore.className = "icon-btn";
    restore.title = "Restore from archive";
    restore.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8"/></svg>`;
    restore.addEventListener("click", (e) => { e.stopPropagation(); setArchived(group, false); });
    right.append(openAll, restore);
  } else {
    const pin = document.createElement("button");
    pin.className = "icon-btn" + (group.pinned ? " active" : "");
    pin.title = group.pinned ? "Unpin" : "Pin";
    pin.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M5 9l7-7 7 7-3 3v4H8v-4z"/></svg>`;
    pin.addEventListener("click", async (e) => {
      e.stopPropagation();
      group.pinned = !group.pinned;
      await upsertGroup(group);
      rerender();
    });

    const archive = document.createElement("button");
    archive.className = "icon-btn";
    archive.title = "Archive group";
    archive.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>`;
    archive.addEventListener("click", (e) => { e.stopPropagation(); setArchived(group, true); });

    right.append(pin, archive, openAll);
  }

  // Thumbnails get the collapsed preview strip; compact/minimal styles get an
  // actual list of tab rows (favicon + title) instead.
  if (settings.previewStyle === "thumb") {
    header.appendChild(renderPreviewStrip(group));
  } else {
    header.appendChild(renderCompactTabList(group));
  }
  header.addEventListener("click", () => openGroupDetail(group.id));

  card.append(header);
  return card;
}

/**
 * Build a vertical list of a group's tabs as compact favicon + title rows,
 * reusing the switcher's compact tile. Used by list-view cards when the preview
 * style is "compact" or "minimal".
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {HTMLElement} The list container.
 */
function renderCompactTabList(group) {
  return buildTabTiles(group, tileGridClass(), "group-tablist");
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
 * Build the collapsed preview strip (up to five small thumbnails; the fifth is
 * a "+N" overflow indicator when there are more than five tabs).
 * @param {import("../lib/models.js").TabGroup} group The group to render.
 * @returns {HTMLElement} The previews container.
 */
function renderPreviewStrip(group) {
  const wrap = document.createElement("div");
  wrap.className = "previews";
  const shown = group.tabs.slice(0, 5);
  shown.forEach((tab, i) => {
    const cell = document.createElement("div");
    cell.className = "preview";
    if (i === 4 && group.tabs.length > 5) {
      cell.innerHTML = `<span class="preview-more mono">+${group.tabs.length - 4}</span>`;
    } else {
      loadThumb(cell, tab);
    }
    wrap.appendChild(cell);
  });
  return wrap;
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
 * Repaint the cache total and the group list from storage.
 * @returns {Promise<void>}
 */
async function rerender() {
  await refreshCacheTotal();
  await renderActiveView();
}

/**
 * Refresh the cache total shown in the header from the preview store.
 * @returns {Promise<void>}
 */
async function refreshCacheTotal() {
  try {
    const bytes = await getTotalCacheBytes();
    document.getElementById("cache-total").textContent = formatBytes(bytes);
  } catch {
    document.getElementById("cache-total").textContent = "0 B";
  }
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