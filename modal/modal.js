/**
 * @file The group-detail page. Opened in its own browser tab by the popup,
 * reads ?groupId=... from the URL, and persists every change directly through
 * chrome.storage.local + IndexedDB.
 *
 * Layout: a 3-column kanban — Edit (left) | Tabs (middle) | Detail of the
 * selected tab (right) — with a sticky bottom dock showing progress + group
 * actions. Selecting a tab card surfaces its preview, URL, timestamps, cache
 * size, and an auto-resizing note in the right pane.
 *
 * @module modal/modal
 */

import { GROUP_COLORS, GROUP_COLOR_HEX, MODES, DEFAULT_SETTINGS, PREVIEW_STYLES } from "../config/constants.js";
import { getGroup, upsertGroup, deleteGroup, getSettings, updateSettings } from "../lib/storage.js";
import { createSavedTab } from "../lib/models.js";
import {
  getPreview, previewKeyForUrl,
  unpinPreviews, formatBytes,
} from "../lib/previews.js";
import { computeReminderTimes } from "../lib/reminders.js";
import { formatDate, relativeTime, hostOf, escapeHtml, safeHref } from "../lib/format.js";

const params = new URLSearchParams(location.search);
const GROUP_ID = params.get("groupId");

/** Transient edit-form state. */
const edit = { color: GROUP_COLORS[0].key, mode: MODES.consistency.key, tags: [] };

/** Id of the tab locked in via click in the middle column. */
let selectedTabId = null;
/** Id of the tab being hovered in the middle column (transient preview). */
let hoveredTabId = null;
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

/**
 * Entry point: render once, then wire static controls.
 * @returns {Promise<void>}
 */
async function init() {
  if (!GROUP_ID) {
    document.body.textContent = "Missing group id.";
    return;
  }
  document.title = "Tabbit · Group";
  settings = await getSettings();
  wireStaticControls();
  await render({ seedEdits: true });
  // Live-update the "time left" countdown once a second.
  setInterval(() => { if (tickGroup) paintTimeLeft(tickGroup); }, 1000);
}

/**
 * Paint the dock's "time left" label, value, tone, and bar from a group's
 * deadline. Called on every render and once a second by the ticker.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function paintTimeLeft(group) {
  const tl = timeLeft(group);
  document.getElementById("m-time-label").textContent = tl.label;
  const text = document.getElementById("m-time-text");
  text.textContent = tl.text;
  text.title = group.deadline ? new Date(group.deadline).toLocaleString() : "";
  const timeBar = document.querySelector(".m-bar-time");
  timeBar.classList.remove("tone-warning", "tone-danger");
  if (tl.tone) timeBar.classList.add(tl.tone);
  document.getElementById("m-time-fill").style.width = `${tl.pct}%`;
}

/**
 * Wire close, save, open-all, and delete controls.
 * @returns {void}
 */
function wireStaticControls() {
  document.getElementById("close-btn").addEventListener("click", () => window.close());
  document.getElementById("m-save-edits").addEventListener("click", saveEdits);
  document.getElementById("m-open-all").addEventListener("click", openAll);
  document.getElementById("m-delete").addEventListener("click", onDeleteClick);
  document.getElementById("m-pin-toggle").addEventListener("click", togglePin);
  document.getElementById("m-mark-all").addEventListener("click", markAllDone);
  document.getElementById("m-sort").addEventListener("change", (e) => {
    sortMode = e.target.value;
    render();
  });
  document.getElementById("m-add-btn").addEventListener("click", addTab);
  document.getElementById("m-add-url").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addTab();
    if (e.key === "Escape") toggleAddRow(false);
  });
  document.getElementById("m-add-toggle").addEventListener("click", () => toggleAddRow());
  document.getElementById("m-count-dec").addEventListener("click", () => stepCount(-1));
  document.getElementById("m-count-inc").addEventListener("click", () => stepCount(1));
  document.getElementById("m-style-toggle").addEventListener("click", cycleTabStyle);
  document.getElementById("m-twocol-toggle").addEventListener("click", toggleTwoColumn);

  wireLeftTabs();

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
  thumb: "Tab list: thumbnails — click for compact",
  compact: "Tab list: compact — click for minimal",
  minimal: "Tab list: minimal — click for thumbnails",
};

/**
 * Reflect the current tab-list density + two-column state on their buttons.
 * @returns {void}
 */
function applyStyleButtons() {
  const styleBtn = document.getElementById("m-style-toggle");
  styleBtn.classList.toggle("is-active", settings.modalTabStyle !== "thumb");
  styleBtn.dataset.style = settings.modalTabStyle;
  styleBtn.title = STYLE_LABELS[settings.modalTabStyle] ?? STYLE_LABELS.thumb;

  const twoColBtn = document.getElementById("m-twocol-toggle");
  const available = settings.modalTabStyle !== "thumb";
  twoColBtn.disabled = !available;
  twoColBtn.classList.toggle("is-active", available && settings.modalTwoColumn);
  twoColBtn.title = available
    ? "Two-column layout"
    : "Two-column layout (needs compact or minimal)";
}

/**
 * Advance the tab-list density (thumb → compact → minimal), persist, repaint.
 * @returns {Promise<void>}
 */
async function cycleTabStyle() {
  const i = PREVIEW_STYLES.indexOf(settings.modalTabStyle);
  const next = PREVIEW_STYLES[(i + 1) % PREVIEW_STYLES.length];
  settings = await updateSettings({ modalTabStyle: next });
  applyStyleButtons();
  await render();
}

/**
 * Toggle the two-column layout (only meaningful for compact/minimal styles).
 * @returns {Promise<void>}
 */
async function toggleTwoColumn() {
  if (settings.modalTabStyle === "thumb") return;
  settings = await updateSettings({ modalTwoColumn: !settings.modalTwoColumn });
  applyStyleButtons();
  await render();
}

/**
 * Show, hide, or toggle the inline add-tab row in the middle column, syncing the
 * "+" button's active state. Focuses the URL field when opening.
 * @param {boolean} [show] Force a state; omit to toggle.
 * @returns {void}
 */
function toggleAddRow(show) {
  const row = document.getElementById("m-add-row");
  const open = show ?? row.hidden;
  row.hidden = !open;
  document.getElementById("m-add-toggle").classList.toggle("is-active", open);
  if (open) document.getElementById("m-add-url").focus();
}

/**
 * Wire the left-column tabs (Edit / Info). The active tab is remembered across
 * sessions in localStorage.
 * @returns {void}
 */
function wireLeftTabs() {
  const tabs = [...document.querySelectorAll(".ltab")];
  // v2: reset stale stored prefs so the Info tab (HTML default) wins; the
  // user's choice from here on is still remembered.
  const saved = localStorage.getItem("tabbit-left-tab-v2");
  if (saved && tabs.some((t) => t.dataset.tab === saved)) selectLeftTab(saved);
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      selectLeftTab(tab.dataset.tab);
      localStorage.setItem("tabbit-left-tab-v2", tab.dataset.tab);
    });
  });
}

/**
 * Activate one left-column tab and reveal its panel.
 * @param {string} name The tab key ("edit" | "info" | "add").
 * @returns {void}
 */
function selectLeftTab(name) {
  document.querySelectorAll(".ltab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("is-active", on);
    t.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".ltab-panel").forEach((p) => {
    p.classList.toggle("is-active", p.dataset.panel === name);
  });
  // The Info panel is rendered lazily; fill it the moment it becomes visible.
  if (name === "info" && tickGroup) renderInfoPanel(tickGroup);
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

  // Reflect the group in the browser tab's own metadata (title + favicon),
  // so the tab strip reads "Project · Tabbit" instead of the raw modal URL.
  document.title = `${group.name} · Tabbit`;
  setFavicon(group.color);

  // Auto-select the first tab if none chosen yet, or restore the selection if
  // it still exists. Falls back to the first tab when the selected one is gone.
  if (!group.tabs.some((t) => t.id === selectedTabId)) {
    selectedTabId = group.tabs[0]?.id ?? null;
  }

  // Dock: progress + time-left bars
  const doneCount = group.tabs.filter((t) => t.done).length;
  const total = group.tabs.length;
  const donePct = total ? Math.round((doneCount / total) * 100) : 0;
  document.getElementById("m-progress-text").textContent = `${doneCount} / ${total} done`;
  document.getElementById("m-bar-fill").style.width = `${donePct}%`;

  tickGroup = group;
  paintTimeLeft(group);

  // Edit fields — only seed on initial open so re-renders triggered by tab
  // actions don't clobber the user's unsaved edits.
  if (seedEdits) {
    edit.color = group.color;
    edit.mode = group.reminderMode;
    edit.tags = [...(group.tags ?? [])];
    document.getElementById("m-name").value = group.name;
    document.getElementById("m-deadline").value = toLocalDatetimeInput(group.deadline);
    document.getElementById("m-count").value = String(group.reminderCount);
    syncCountStepper();
    buildSwatches();
    buildModeToggle();
    buildTags();
  }

  // Middle: duplicate banner + tab cards (sorted, then text-filtered)
  renderDupeBanner(group);
  const visible = sortedTabs(group).filter((t) => matchesQuery(t));
  document.getElementById("m-tabs-count").textContent =
    tabQuery ? `${visible.length} / ${total}` : `${total} total`;
  const tabsHost = document.getElementById("m-tabs");
  const compactStyle = settings.modalTabStyle !== "thumb";
  tabsHost.className = "tabs-stack" +
    (compactStyle ? " is-compact" : "") +
    (settings.modalTabStyle === "minimal" ? " is-minimal" : "") +
    (compactStyle && settings.modalTwoColumn ? " is-twocol" : "");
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
    if (inProgress.length) {
      tabsHost.appendChild(renderTabSection(group, "inprogress", "In progress", inProgress, canDrag));
    }
    if (done.length) {
      tabsHost.appendChild(renderTabSection(group, "done", "Done", done, false));
    }
  }

  // Right: detail pane for the selected (or hovered) tab
  renderDetailPane(group);

  // Left: controls always; the Info panel (schedule + stats) only when it's
  // the visible tab — rendering stats walks every tab's cached preview, so
  // doing it on every action while hidden is pure waste.
  renderControlsCard(group);
  if (isInfoVisible()) renderInfoPanel(group);
}

/**
 * Whether the Info left-tab panel is currently shown.
 * @returns {boolean}
 */
function isInfoVisible() {
  const panel = document.querySelector('.ltab-panel[data-panel="info"]');
  return !!panel && panel.classList.contains("is-active");
}

/**
 * Render the Info panel's contents (reminder schedule + stats).
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderInfoPanel(group) {
  renderScheduleCard(group);
  renderStatsCard(group);
}

/**
 * Render the color swatches inside the edit block.
 * @returns {void}
 */
function buildSwatches() {
  const wrap = document.getElementById("m-colors");
  wrap.innerHTML = "";
  GROUP_COLORS.forEach((c) => {
    const el = document.createElement("div");
    el.className = "swatch" + (c.key === edit.color ? " is-active" : "");
    el.style.background = c.hex;
    el.title = c.key;
    el.addEventListener("click", () => {
      edit.color = c.key;
      wrap.querySelectorAll(".swatch").forEach((s) => s.classList.remove("is-active"));
      el.classList.add("is-active");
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

  const name = document.getElementById("m-name").value.trim() || group.name;
  const deadlineStr = document.getElementById("m-deadline").value;
  const count = Math.max(COUNT_MIN, Math.min(COUNT_MAX, Number(document.getElementById("m-count").value) || 0));
  const newDeadline = deadlineStr ? new Date(deadlineStr).getTime() : null;

  const deadlineChanged = newDeadline !== group.deadline;
  const reminderChanged = count !== group.reminderCount || edit.mode !== group.reminderMode;

  group.name = name;
  group.color = edit.color;
  group.deadline = newDeadline;
  group.reminderCount = count;
  group.reminderMode = edit.mode;
  group.tags = [...edit.tags];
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
 * @returns {HTMLElement} The card element.
 */
function renderTabCard(group, tab, draggable) {
  const card = document.createElement("div");
  card.dataset.tabId = tab.id;
  card.className =
    "tab-card" +
    (tab.done ? " done" : "") +
    (tab.id === selectedTabId ? " is-selected" : "");
  card.addEventListener("click", () => selectTab(tab.id));
  card.addEventListener("mouseenter", () => previewTab(tab.id));
  card.addEventListener("mouseleave", () => previewTab(null));

  if (draggable) wireDrag(card, group, tab);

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
  if (tab.lastOpenedAt) meta.push(`<span>Opened ${relativeTime(tab.lastOpenedAt)}</span>`);
  const noteBadge = (tab.note ?? "").trim()
    ? `<span class="tab-card-note" title="Has a note"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg></span>`
    : "";
  if (style === "minimal") {
    // Minimal: title only (least height); full metadata lives in the tooltip.
    body.innerHTML = `<div class="tab-card-title">${escapeHtml(tab.title)}</div>`;
    const metaPlain = [host, `Saved ${relativeTime(tab.addedAt)}`,
      tab.lastOpenedAt ? `Opened ${relativeTime(tab.lastOpenedAt)}` : ""].filter(Boolean).join(" · ");
    card.title = `${tab.title}\n${metaPlain}`;
  } else {
    body.innerHTML = `
      <div class="tab-card-title">${escapeHtml(tab.title)}</div>
      <div class="tab-card-meta">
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

  card.append(check, visual, body, actions);
  return card;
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
 * @returns {HTMLElement} The section element.
 */
function renderTabSection(group, key, label, tabs, draggable) {
  const section = document.createElement("section");
  section.className = "tab-section";
  if (localStorage.getItem(`tabbit-tabsec-${key}`) === "1") section.classList.add("is-collapsed");

  const head = document.createElement("button");
  head.type = "button";
  head.className = "tab-section-head";
  head.innerHTML =
    `<svg class="tab-section-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>` +
    `<span class="tab-section-label">${label}</span>` +
    `<span class="tab-section-count mono">${tabs.length}</span>`;
  head.addEventListener("click", () => {
    const collapsed = !section.classList.contains("is-collapsed");
    section.classList.toggle("is-collapsed", collapsed);
    localStorage.setItem(`tabbit-tabsec-${key}`, collapsed ? "1" : "0");
  });

  const body = document.createElement("div");
  body.className = "tab-section-body";
  tabs.forEach((tab) => body.appendChild(renderTabCard(group, tab, draggable)));

  section.append(head, body);
  return section;
}

/**
 * Wire HTML5 drag-and-drop reordering onto a tab card.
 * @param {HTMLElement} card The card element.
 * @param {import("../lib/models.js").TabGroup} group The owning group.
 * @param {import("../lib/models.js").SavedTab} tab The card's tab.
 * @returns {void}
 */
function wireDrag(card, group, tab) {
  card.draggable = true;

  card.addEventListener("dragstart", (e) => {
    dragTabId = tab.id;
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", tab.id); } catch { /* ignore */ }
  });

  card.addEventListener("dragend", () => {
    dragTabId = null;
    document.querySelectorAll(".tab-card").forEach((c) =>
      c.classList.remove("dragging", "drop-before", "drop-after")
    );
  });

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
 * Lock a tab in as the current selection (click). Updates the highlight in
 * the middle column and repaints the detail pane.
 * @param {string} tabId The tab id to select.
 * @returns {Promise<void>}
 */
async function selectTab(tabId) {
  selectedTabId = tabId;
  hoveredTabId = null;
  const group = await loadGroup();
  if (!group) return;
  // Re-highlight in the middle column using the sorted view order.
  const order = sortedTabs(group);
  const cards = document.querySelectorAll(".tab-card");
  cards.forEach((el, i) => el.classList.toggle("is-selected", order[i]?.id === tabId));
  renderDetailPane(group);
}

/**
 * Show a transient preview of a tab in the detail pane on hover. Pass null on
 * mouseleave to revert to the locked selection.
 * @param {string|null} tabId The tab id to preview, or null to revert.
 * @returns {Promise<void>}
 */
async function previewTab(tabId) {
  if (hoveredTabId === tabId) return;
  // Don't yank the pane away if the user is mid-edit in the note textarea.
  const note = document.querySelector(".detail-note");
  if (note && document.activeElement === note) return;
  // Hovering the already-selected tab is a no-op (avoids needless re-render).
  if (tabId === selectedTabId && hoveredTabId === null) return;
  hoveredTabId = tabId;
  const group = await loadGroup();
  if (!group) return;
  renderDetailPane(group);
}

/**
 * The tab whose details should currently fill the right pane: hover wins over
 * click, click wins over nothing.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {import("../lib/models.js").SavedTab|null}
 */
function displayedTab(group) {
  const id = hoveredTabId ?? selectedTabId;
  return id ? group.tabs.find((t) => t.id === id) ?? null : null;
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
  const empty = document.getElementById("m-detail-empty");
  const content = document.getElementById("m-detail-content");
  const tab = displayedTab(group);

  if (!tab) {
    empty.hidden = false;
    content.hidden = true;
    content.innerHTML = "";
    return;
  }

  empty.hidden = true;
  content.hidden = false;
  content.innerHTML = "";

  // Big preview
  const preview = document.createElement("div");
  preview.className = "detail-preview";
  loadThumb(preview, tab);
  content.appendChild(preview);

  // Title + linked URL
  const title = document.createElement("div");
  title.className = "detail-title";
  // Cap at 100 chars so a very long title doesn't dominate the pane; the full
  // title stays in the tooltip.
  title.textContent = tab.title.length > 100 ? `${tab.title.slice(0, 100)}…` : tab.title;
  title.title = tab.title;
  content.appendChild(title);

  const url = document.createElement("a");
  url.className = "detail-url";
  url.href = safeHref(tab.url);
  url.target = "_blank";
  url.rel = "noopener";
  // Show at most 100 chars so very long links don't dominate the pane; the full
  // URL stays in the href and the tooltip.
  url.textContent = tab.url.length > 100 ? `${tab.url.slice(0, 100)}…` : tab.url;
  url.title = tab.url;
  content.appendChild(url);

  // Note (auto-resizing)
  const noteLabel = document.createElement("div");
  noteLabel.className = "detail-note-label";
  noteLabel.innerHTML = `<span>Note</span><span class="mono" id="m-note-status"></span>`;
  content.appendChild(noteLabel);

  const note = document.createElement("textarea");
  note.className = "detail-note";
  note.placeholder = "Add a note…";
  note.value = tab.note ?? "";
  note.addEventListener("input", () => autoresize(note));
  note.addEventListener("blur", async () => {
    if (note.value === (tab.note ?? "")) return;
    tab.note = note.value;
    await upsertGroup(group);
    setNoteStatus("saved");
  });
  content.appendChild(note);
  // Resize once after insertion so scrollHeight measures correctly.
  requestAnimationFrame(() => autoresize(note));

  // Meta: saved / opened / cache
  const meta = document.createElement("dl");
  meta.className = "detail-meta";
  meta.innerHTML = `
    <dt>Saved</dt><dd>${relativeTime(tab.addedAt)}</dd>
    <dt>Last opened</dt><dd>${tab.lastOpenedAt ? relativeTime(tab.lastOpenedAt) : "—"}</dd>
    <dt>Cache</dt><dd id="m-cache-size">—</dd>
  `;
  content.appendChild(meta);
  // Async fill cache size if a real preview exists.
  fillCacheSize(tab);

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
 * Resize a textarea to fit its content.
 * @param {HTMLTextAreaElement} el The textarea.
 * @returns {void}
 */
function autoresize(el) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/**
 * Briefly flash a status word next to the note label.
 * @param {string} text The text to show.
 * @returns {void}
 */
function setNoteStatus(text) {
  const status = document.getElementById("m-note-status");
  if (!status) return;
  status.textContent = text;
  setTimeout(() => { status.textContent = ""; }, 1400);
}

/**
 * Look up the cached preview size for a tab and fill the cache cell.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {Promise<void>}
 */
async function fillCacheSize(tab) {
  const cell = document.getElementById("m-cache-size");
  if (!cell) return;
  try {
    const key = tab.previewKey ?? previewKeyForUrl(tab.url);
    const blob = await getPreview(key);
    cell.textContent = blob ? formatBytes(blob.size) : "—";
  } catch {
    cell.textContent = "—";
  }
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
 * Render the controls card: pin toggle label + sort dropdown current value.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {void}
 */
function renderControlsCard(group) {
  const pinBtn = document.getElementById("m-pin-toggle");
  pinBtn.classList.toggle("is-active", !!group.pinned);
  document.getElementById("m-pin-label").textContent = group.pinned ? "Pinned" : "Pin group";
  // Sort dropdown is user-controlled state; only sync if it drifted.
  const select = document.getElementById("m-sort");
  if (select.value !== sortMode) select.value = sortMode;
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
 * Add a tab to the group from the quick-add URL field.
 * @returns {Promise<void>}
 */
async function addTab() {
  const input = document.getElementById("m-add-url");
  const url = input.value.trim();
  if (!url) return;
  let parsed;
  try { parsed = new URL(url); } catch {
    flashButton("m-add-btn", "Invalid URL");
    return;
  }
  const group = await loadGroup();
  if (!group) return;
  // Seed with the hostname so the card looks clean immediately; the real page
  // title is fetched below and fills in once it arrives.
  const tab = createSavedTab({ url: parsed.href, title: parsed.hostname, favIconUrl: "" });
  tab.previewKey = previewKeyForUrl(parsed.href);
  group.tabs.push(tab);
  await upsertGroup(group);
  input.value = "";
  selectedTabId = tab.id;
  await render();
  input.focus(); // keep the row open so several tabs can be added in a row

  const title = await fetchPageTitle(parsed.href);
  if (!title) return;
  // Re-read the group: the user may have edited it while the fetch was inflight.
  const fresh = await loadGroup();
  const saved = fresh?.tabs.find((t) => t.id === tab.id);
  if (!saved) return;
  saved.title = title;
  await upsertGroup(fresh);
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
  chrome.tabs.create({ url: tab.url, active: false });
  tab.lastOpenedAt = Date.now();
  group.lastOpenedAt = Date.now();
  await upsertGroup(group);
  await render();
}

/**
 * Reopen every tab in the group, then close the page.
 * @returns {Promise<void>}
 */
async function openAll() {
  const group = await loadGroup();
  if (!group) return;
  const now = Date.now();
  for (const tab of group.tabs) {
    chrome.tabs.create({ url: tab.url, active: false });
    tab.lastOpenedAt = now;
  }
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
 * Delete the open group: clear its reminders, unpin its previews, then close.
 * @returns {Promise<void>}
 */
async function removeGroup() {
  const group = await loadGroup();
  if (!group) return;
  await chrome.runtime.sendMessage({ type: "CLEAR_REMINDERS", groupId: group.id });
  await unpinPreviews(group.tabs.map((t) => t.previewKey).filter(Boolean));
  await deleteGroup(group.id);
  window.close();
}

// ============================================================
// Helpers
// ============================================================

/**
 * Load a tab's cached thumbnail into a container, falling back to its favicon.
 * @param {HTMLElement} container The element to fill with an <img>.
 * @param {import("../lib/models.js").SavedTab} tab The tab.
 * @returns {Promise<void>}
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

/**
 * Set the page favicon to a rounded square in the group's color, so the open
 * group is recognizable in the browser's tab strip.
 * @param {string} colorKey One of the GROUP_COLORS keys.
 * @returns {void}
 */
function setFavicon(colorKey) {
  const hex = GROUP_COLOR_HEX[colorKey] ?? "#6366F1";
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
 * Format a group's deadline as a {label, text, pct, tone} bundle.
 * @param {import("../lib/models.js").TabGroup} group The group.
 * @returns {{label: string, text: string, pct: number, tone: string|null}}
 */
function timeLeft(group) {
  if (!group.deadline) return { label: "Time left", text: "No deadline", pct: 0, tone: null };
  const now = Date.now();
  const total = group.deadline - group.createdAt;
  const remaining = group.deadline - now;
  if (remaining <= 0) return { label: "Time left", text: "Overdue", pct: 0, tone: "tone-danger" };
  const pct = total > 0 ? Math.round((remaining / total) * 100) : 0;
  const secs = Math.floor(remaining / 1000);
  const mins = Math.floor(secs / 60);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  let text;
  // Seconds only matter inside the final hour — a ticking second hand on a
  // multi-day deadline is just noise.
  if (days >= 1) text = `${days}d ${hours % 24}h`;
  else if (hours >= 1) text = `${hours}h ${mins % 60}m`;
  else if (mins >= 1) text = `${mins}m ${secs % 60}s`;
  else text = `${secs}s`;
  const tone = mins < 60 ? "tone-danger" : hours < 24 ? "tone-warning" : null;
  return { label: "Time left", text, pct: Math.max(0, Math.min(100, pct)), tone };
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
  el.hidden = false;
  toastExpire = onExpire;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; flushToastExpire(); }, duration);
}

// ---- Two-step delete confirm ------------------------------------------------

/** Whether the delete button is armed (awaiting a confirming second click). */
let deleteArmed = false;
/** Timeout that disarms the delete button. */
let deleteArmTimer = null;

/**
 * First click arms the delete button (turns it red); a second click within a
 * few seconds actually deletes. Prevents one-click loss of a whole group.
 * @returns {void}
 */
function onDeleteClick() {
  const btn = document.getElementById("m-delete");
  if (!deleteArmed) {
    deleteArmed = true;
    btn.textContent = "Confirm delete";
    btn.classList.add("is-armed");
    deleteArmTimer = setTimeout(disarmDelete, 3000);
    return;
  }
  clearTimeout(deleteArmTimer);
  removeGroup();
}

/**
 * Reset the delete button to its idle state.
 * @returns {void}
 */
function disarmDelete() {
  deleteArmed = false;
  const btn = document.getElementById("m-delete");
  btn.textContent = "Delete group";
  btn.classList.remove("is-armed");
}

document.addEventListener("DOMContentLoaded", init);
