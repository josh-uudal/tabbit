/**
 * @file The side panel's group list. popup.js runs in the side panel with
 * `?surface=panel` and hands the main list to `renderPanel`; everything else
 * (header, New group, archived section, toasts) is the popup's own.
 *
 * Layout "icons" (A1): every group is two lines, its name and clock, then one
 * site icon per tab, at most two rows before a "+N" button that drops down the
 * rest. Layout "tree" (A2): one line per group; open groups list their tabs.
 * @module popup/panel
 */

import { GROUP_COLOR_HEX } from "../config/constants.js";
import { nextUndoneTab } from "../lib/storage.js";
import { hostOf, isSaveableUrl, relativeTime } from "../lib/format.js";
import { paintDeparture, paintVisit, compareDepartures, groupDeparture, visitStatus } from "../lib/departures.js";
import { iconsPerRow, iconOverflow, filterGroups } from "../lib/sidepanel.js";
import { ACTION_ICONS } from "../lib/group-actions.js";

/**
 * What the panel may do, wired by popup.js to its own actions.
 * @typedef {object} PanelContext
 * @property {import("../lib/models.js").Settings} settings The current settings.
 * @property {object[]} active All active groups before tag and search filtering.
 * @property {(group: object, tab: object) => Promise<void>} openTab Reopen a saved tab.
 * @property {(groupId: string) => Promise<void>} openGroup Open a group's page.
 * @property {(group: object) => Promise<void>} addCurrentTab Add the page you're on.
 * @property {(group: object, tab: object, done: boolean) => Promise<void>} toggleDone Tick a tab off or back on.
 * @property {(groupId: string, tabId: string) => Promise<void>} removeTab Remove a tab (with undo).
 * @property {(patch: object) => Promise<void>} saveSettings Persist a settings change.
 * @property {(anchor: HTMLElement|{x: number, y: number}, group: object, moves?: object) => void} groupMenu
 *   Open a group's full action menu (the same list as the popup and group page).
 * @property {(anchor: HTMLElement|{x: number, y: number}, group: object, tab: object) => void} tabMenu
 *   Open a tab's menu: open, mark done, remove.
 * @property {(item: object, from: HTMLElement) => void} startDrag A tab or
 *   group started being dragged from an element: show the Done · Archive ·
 *   Delete bar for it, next to that element.
 * @property {() => void} endDrag The drag ended, dropped or not.
 */

/** Icon size and gap, in px; must match .pn-icon and .pn-icons in panel.css. */
const ICON = 20;
const GAP = 4;
/** Icon rows a group shows before the rest go behind "+N". */
const MAX_ROWS = 2;
/** Icon slots the "+N" button fills: it is exactly 2 icons and a gap wide (44px). */
const MORE_SLOTS = 2;

/** The groups on screen, by id, with the context they were drawn with. */
let drawn = new Map();
/** The context of the last render, for re-laying out on resize. */
let lastCtx = null;
/** Width the icon rows were last laid out at, so a resize only relays on change. */
let laidOutAt = 0;
/** Watches the list's width: a dragged panel edge changes how many icons fit. */
let resizeWatch = null;
/** The group whose overflow dropdown is open, kept across redraws. */
let openDropId = null;
/** The groups last rendered, for redrawing locally after a layout change. */
let lastShown = [];
/** The archived groups last rendered, likewise. */
let lastArchived = [];
/** Whether the archived section is unfolded. Cosmetic, so localStorage. */
let archivedOpen = readArchivedOpen();
/** Tree groups whose "+ N more" was clicked. Not saved: it's this sitting only. */
const treeShowAll = new Set();
/** Expanded Done sections last only while this panel is open. */
const doneOpen = new Set();
/** Tabs a tree group lists before "+ N more". */
const TREE_FIRST = 6;
/** What's typed in the search box, kept across redraws. */
let query = "";
/** The stored groups behind what's on screen, by id. */
let originals = new Map();
/** Whether the page you're on could be saved at the last check; null before one. */
let lastSaveable = null;
/** How long a clicked tab stays marked as opened, in ms (the popup's tiles use the same). */
const OPENED_MS = 1500;
/** How long the mark takes to fade once it's done; must match .is-fading in panel.css. */
const FADE_MS = 600;
/** The tab just opened from the panel, so the mark outlives the redraw that
 * saving its open time causes. @type {{tabId: string, at: number}|null} */
let justOpened = null;
/** @type {number|undefined} Timer that clears the opened mark. */
let openedTimer;
/** @type {number|undefined} Timer that ends the fade. */
let fadeTimer;

/**
 * Mark a tab as just opened: on every element drawn for it now, and on any
 * drawn for it until the mark runs out. It comes on at once and then fades
 * out, the one transition the panel allows itself (is-fading carries it).
 * @param {string} tabId The saved tab's id.
 * @returns {void}
 */
function markOpened(tabId) {
  const at = Date.now();
  justOpened = { tabId, at };
  clearTimeout(fadeTimer);
  document.querySelectorAll("#groups .is-opened, #groups .is-fading")
    .forEach((el) => el.classList.remove("is-opened", "is-fading"));
  document.querySelectorAll(`#groups [data-tab-id="${CSS.escape(tabId)}"]`).forEach((el) => el.classList.add("is-opened"));
  clearTimeout(openedTimer);
  openedTimer = setTimeout(() => {
    if (justOpened?.at !== at) return;
    justOpened = null;
    // Swapped in one step, so the browser fades from the mark to nothing.
    document.querySelectorAll("#groups .is-opened").forEach((el) => {
      el.classList.add("is-fading");
      el.classList.remove("is-opened");
    });
    fadeTimer = setTimeout(() => {
      document.querySelectorAll("#groups .is-fading").forEach((el) => el.classList.remove("is-fading"));
    }, FADE_MS);
  }, OPENED_MS);
}

/**
 * Whether a tab was opened from the panel moments ago.
 * @param {string} tabId The saved tab's id.
 * @returns {boolean}
 */
function wasJustOpened(tabId) {
  return justOpened?.tabId === tabId && Date.now() - justOpened.at < OPENED_MS;
}

/**
 * Open a tab, marking it at once so the click answers before the tab does.
 * @param {PanelContext} ctx Actions.
 * @param {import("../lib/models.js").TabGroup} g The tab's group as drawn.
 * @param {import("../lib/models.js").SavedTab} t The tab.
 * @returns {void}
 */
function openWithMark(ctx, g, t) {
  markOpened(t.id);
  ctx.openTab(own(g), t);
}

/** Tree groups open during the current search. Not saved: a new search starts
 * with every match open again. Null when there's no search. */
let searchOpen = null;

/**
 * The stored group behind one on screen. A search shows copies holding only
 * the matching tabs; an action must save the real group, or it would drop the
 * tabs the search hid.
 * @param {import("../lib/models.js").TabGroup} g A group as drawn.
 * @returns {import("../lib/models.js").TabGroup}
 */
function own(g) {
  return originals.get(g.id) ?? g;
}

/**
 * Render the panel's list of groups into `#groups`.
 * @param {import("../lib/models.js").TabGroup[]} shown The groups to list, already sorted.
 * @param {PanelContext} ctx Actions and settings.
 * @param {import("../lib/models.js").TabGroup[]} [archived] The archived
 *   groups, listed folded under "Archived" at the end (not while searching).
 * @returns {void}
 */
export function renderPanel(all, ctx, archived = lastArchived) {
  const focus = focusKey();
  draw(all, ctx, archived);
  restoreFocus(focus);
  wireHover();
  refreshHover();
}

// ============================================================
// Hover details
// ============================================================

/** Whether the list has its hover listeners yet. */
let hoverWired = false;
/** What the hover line is showing, so moving within it doesn't rebuild it. */
let hoverKey = "";

/**
 * Wire the hover line, once. The pointer decides what it shows; keyboard focus
 * does when the pointer isn't over the list. Gaps inside a group (between
 * icons) keep what's shown, so sweeping along a row doesn't flicker.
 * @returns {void}
 */
function wireHover() {
  if (hoverWired) return;
  const list = document.getElementById("groups");
  if (!list || !document.getElementById("panel-hover")) return;
  hoverWired = true;
  list.addEventListener("pointerover", (e) => {
    const hit = hoverTarget(e.target);
    if (hit || !e.target.closest?.(".pn-group")) showHover(hit);
  });
  list.addEventListener("pointerleave", () => showHover(hoverTarget(focusedInList())));
  list.addEventListener("focusin", (e) => { if (!list.matches(":hover")) showHover(hoverTarget(e.target)); });
  list.addEventListener("focusout", (e) => {
    if (!list.contains(e.relatedTarget) && !list.matches(":hover")) showHover(null);
  });
}

/**
 * The element in the list with keyboard focus, if any.
 * @returns {Element|null}
 */
function focusedInList() {
  return document.querySelector("#groups :focus-visible");
}

/**
 * Show again whatever is under the pointer (or focused) after a redraw, which
 * may have changed it, removed it, or replaced its element.
 * @returns {void}
 */
function refreshHover() {
  const list = document.getElementById("groups");
  if (!list || !document.getElementById("panel-hover")) return;
  const under = [...list.querySelectorAll(":hover")].pop();
  hoverKey = "";
  showHover(hoverTarget(under || focusedInList()));
}

/**
 * What an element in the list stands for: a tab (an icon, or a tree line) or a
 * group (its name line).
 * @param {Element|null} el The element under the pointer or focused.
 * @returns {{g: object, t?: object, isNext?: boolean}|null}
 */
function hoverTarget(el) {
  if (!el?.closest) return null;
  const tabEl = el.closest(".pn-icon[data-tab-id], .pt-tab[data-tab-id]");
  const groupEl = tabEl || el.closest(".pn-line, .pt-group");
  const g = drawn.get(groupEl?.closest("[data-group-id]")?.dataset.groupId);
  if (!g) return null;
  if (!tabEl) return { g };
  const t = g.tabs.find((x) => x.id === tabEl.dataset.tabId);
  return t ? { g, t, isNext: tabEl.classList.contains("is-next") } : null;
}

/**
 * Fill the hover line: a tab's icon, title, site and state, a group's colour,
 * name and count, or a hint when the pointer is elsewhere.
 * @param {{g: object, t?: object, isNext?: boolean}|null} hit What to describe.
 * @returns {void}
 */
function showHover(hit) {
  const box = document.getElementById("panel-hover");
  if (!box) return;
  const key = !hit ? "" : hit.t
    ? `t:${hit.t.id}:${hit.t.done}:${hit.isNext}:${hit.t.title}:${hit.t.url}`
    : `g:${hit.g.id}:${hit.g.name}:${hit.g.tabs.length}:${hit.g.tabs.filter((t) => t.done).length}`;
  if (key && key === hoverKey) return;
  hoverKey = key;
  box.replaceChildren();
  box.style.setProperty("--g", hit ? GROUP_COLOR_HEX[hit.g.color] || "var(--text-tertiary)" : "");
  const span = (cls, text) => {
    const s = document.createElement("span");
    s.className = cls;
    s.textContent = text;
    return s;
  };
  if (!hit) {
    box.append(span("ph-hint", lastCtx?.settings.panelSort === "manual"
      ? "Drag a group to move it · or press Alt + ↑ ↓"
      : "Hover for details · drag a tab or group to act on it"));
    return;
  }
  // Two lines, as in the popup's detailed rows: the name, then where and when.
  const top = span("ph-top", "");
  const text = span("ph-text", "");
  if (hit.t) {
    const { t } = hit;
    const fav = span("ph-fav", "");
    fav.appendChild(favOf(t));
    const title = span("ph-title", t.title || t.url);
    if (t.done) title.classList.add("is-done");
    top.append(title);
    if (hit.isNext || t.done) {
      const tag = span("ph-tag", hit.isNext ? "Next" : "Done");
      tag.dataset.kind = hit.isNext ? "next" : "done";
      top.append(tag);
    }
    const active = t.lastOpenedAt ? `Last active ${relativeTime(t.lastOpenedAt)}` : `Saved ${relativeTime(t.addedAt)}`;
    // A local file's source is usually its title too; printing both stutters.
    const src = hostOf(t.url).replace(/^www\./, "");
    text.append(top, span("ph-meta", src && src !== t.title ? `${src} · ${active}` : active));
    box.append(fav, text);
    return;
  }
  const { g } = hit;
  const done = g.tabs.filter((t) => t.done).length;
  const n = g.tabs.length;
  const meta = g.deadline != null
    ? `${done}/${n} done · ${groupDeparture(g).spoken}`
    : `${n} ${n === 1 ? "tab" : "tabs"} · ${visitStatus(g.lastOpenedAt ?? null).spoken}`;
  top.append(span("ph-title", g.name));
  text.append(top, span("ph-meta", meta));
  box.append(span("ph-sw", ""), text);
}

/**
 * Where keyboard focus is in the list, described so it can be found again in
 * a rebuilt list: the control's class and the group and tab it belongs to.
 * @returns {{cls: string, groupId?: string, tabId?: string}|null}
 */
function focusKey() {
  const el = document.activeElement;
  if (!el || !document.getElementById("groups")?.contains(el)) return null;
  return {
    cls: el.classList[0],
    groupId: el.closest("[data-group-id]")?.dataset.groupId,
    tabId: el.closest("[data-tab-id]")?.dataset.tabId,
  };
}

/**
 * Put focus back on the same control after a redraw, or failing that on its
 * group, so a keyboard user keeps their place.
 * @param {ReturnType<typeof focusKey>} key What had focus.
 * @returns {void}
 */
function restoreFocus(key) {
  if (!key || document.getElementById("groups").contains(document.activeElement)) return;
  const inGroup = key.groupId
    ? [...document.querySelectorAll(`#groups [data-group-id="${CSS.escape(key.groupId)}"]`)]
    : [];
  const same = (el) => (!key.tabId || el.closest("[data-tab-id]")?.dataset.tabId === key.tabId);
  for (const scope of inGroup) {
    const hit = [scope, ...scope.querySelectorAll(`.${CSS.escape(key.cls)}`)]
      .find((el) => el.classList.contains(key.cls) && same(el));
    if (hit) { hit.focus(); return; }
  }
  inGroup[0]?.querySelector(".pn-name, .pt-toggle")?.focus();
}

/**
 * Draw the list for the current layout and search.
 * @param {import("../lib/models.js").TabGroup[]} all The groups to list, already sorted.
 * @param {PanelContext} ctx Actions and settings.
 * @returns {void}
 */
function draw(all, ctx, archived) {
  lastCtx = ctx;
  lastShown = all;
  lastArchived = archived;
  originals = new Map([...all, ...archived].map((g) => [g.id, g]));
  wireLayoutToggle();
  wireSearch();
  const shown = filterGroups(all, query);
  const tree = ctx.settings.panelLayout === "tree";
  const picked = [tree ? "tree" : "icons", ctx.settings.panelSort === "manual" ? "manual" : "automatic"];
  document.querySelectorAll("[data-panel-layout], [data-panel-sort]").forEach((b) => {
    const on = picked.includes(b.dataset.panelLayout ?? b.dataset.panelSort);
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-checked", String(on));
  });
  // A search looks through the main list only, like the popup's.
  const listedArchive = query ? [] : archived;
  if (query && !shown.length) { closeDrop({ focus: false }); renderNoMatch(); return; }
  if (tree) { closeDrop({ focus: false }); renderTree(shown, ctx, listedArchive); return; }

  const wrap = document.getElementById("groups");
  wrap.innerHTML = "";
  drawn = new Map([...shown, ...listedArchive].map((g) => [g.id, g]));

  appendSections(wrap, shown, ctx, (groups) => groups.forEach((g) => wrap.appendChild(iconRow(g, ctx))));
  if (listedArchive.length) {
    wrap.appendChild(archivedHead(listedArchive.length, ctx));
    if (archivedOpen) listedArchive.forEach((g) => wrap.appendChild(iconRow(g, ctx)));
  }
  if (shown.length) wrap.appendChild(footer(shown));

  layoutAll();
  watchWidth(wrap);
}

function automaticSections(groups) {
  return [
    ["Deadlines", groups.filter((g) => g.deadline != null).sort((a, b) => compareDepartures(a, b))],
    ["Collections", groups.filter((g) => g.deadline == null)],
  ];
}

/** Seed from today's automatic order. Keep hidden groups when rearranging a filtered list. */
function manualIds(ctx) {
  const saved = Array.isArray(ctx.settings.panelOrder) ? ctx.settings.panelOrder : [];
  if (!saved.length) return automaticSections(ctx.active).flatMap(([, groups]) => groups.map((g) => g.id));
  const remaining = new Set([...ctx.active].sort((a, b) => a.createdAt - b.createdAt).map((g) => g.id));
  const known = new Set([...remaining, ...lastArchived.map((g) => g.id)]);
  const ids = saved.filter((id) => known.delete(id));
  ids.forEach((id) => remaining.delete(id));
  return [...ids, ...remaining];
}

function appendSections(wrap, shown, ctx, add) {
  if (ctx.settings.panelSort === "manual") {
    const byId = new Map(shown.map((g) => [g.id, g]));
    if (shown.length) wrap.appendChild(sectionHead("Groups", shown.length));
    add(manualIds(ctx).map((id) => byId.get(id)).filter(Boolean));
    return;
  }
  for (const [label, groups] of automaticSections(shown)) {
    if (!groups.length) continue;
    wrap.appendChild(sectionHead(label, groups.length));
    add(groups);
  }
}

function changeOrder(patch) {
  Object.assign(lastCtx.settings, patch);
  renderPanel(lastShown, lastCtx);
  lastCtx.saveSettings(patch);
}

function moveGroup(id, target, after) {
  const ids = manualIds(lastCtx);
  if (id === target || !ids.includes(id) || !ids.includes(target)) return;
  ids.splice(ids.indexOf(id), 1);
  ids.splice(ids.indexOf(target) + Number(after), 0, id);
  changeOrder({ panelOrder: ids });
}

/** Whether a group can be moved: yours to order, and not archived. */
function canMove(g) {
  return !g.archived && lastCtx?.settings.panelSort === "manual";
}

/** The group listed just above (-1) or below (1) one, if any. */
function neighbourId(id, step) {
  const ids = [...document.querySelectorAll("#groups :is(.pn-group, .pt-group):not(.is-archived)")].map((el) => el.dataset.groupId);
  return ids[ids.indexOf(id) + step];
}

/** Move a group one place, without dragging. */
function stepGroup(id, step) {
  const target = neighbourId(id, step);
  if (target) moveGroup(id, target, step > 0);
}

/** Open a group's menu, led by Move up / Move down when the order is yours. */
function openMenu(at, g, ctx) {
  const items = !canMove(g) ? [] : [
    neighbourId(g.id, -1) && { id: "move-up", label: "Move up", icon: ACTION_ICONS.moveUp },
    neighbourId(g.id, 1) && { id: "move-down", label: "Move down", icon: ACTION_ICONS.moveDown },
  ].filter(Boolean);
  if (items.length) items.push({ divider: true });
  ctx.groupMenu(at, own(g), { items, run: (id) => stepGroup(g.id, id === "move-up" ? -1 : 1) });
}

/** Wire a group's name: right-click for its menu, drag it, and Alt+↑/↓ to move it. */
function wireGroupName(el, g, ctx) {
  onContextMenu(el, (at) => openMenu(at, g, ctx));
  makeDraggable(el, () => ({ kind: "group", groupId: g.id, archived: !!g.archived }), g.name, ctx);
  if (!canMove(g)) return;
  el.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
  el.addEventListener("keydown", (e) => {
    if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    stepGroup(g.id, e.key === "ArrowDown" ? 1 : -1);
  });
}

function wireOrder() {
  document.querySelectorAll("[data-panel-sort]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const { panelSort } = btn.dataset;
      if (!lastCtx || lastCtx.settings.panelSort === panelSort) return;
      changeOrder(panelSort === "manual" ? { panelSort, panelOrder: manualIds(lastCtx) } : { panelSort });
    });
  });
}

/**
 * A section heading: its name and how many groups follow.
 * @param {string} title "Departures" or "Collections".
 * @param {number} count Groups in the section.
 * @returns {HTMLElement}
 */
function sectionHead(title, count) {
  const head = document.createElement("div");
  head.className = "pn-sec";
  head.innerHTML = `<h2 class="pn-sec-title"></h2><span class="pn-sec-count"></span>`;
  head.firstChild.textContent = title;
  head.lastChild.textContent = String(count);
  return head;
}

/**
 * The fold over the archived groups: "Archived" and how many, unfolding to
 * list them in the panel's own layout, so they look, menu and drag like the
 * rest.
 * @param {number} count Archived groups.
 * @param {PanelContext} ctx Actions and settings.
 * @returns {HTMLElement}
 */
function archivedHead(count, ctx) {
  const head = document.createElement("button");
  head.type = "button";
  head.className = "pn-sec pn-arch-head" + (archivedOpen ? " is-open" : "");
  head.setAttribute("aria-expanded", String(archivedOpen));
  head.innerHTML = `<svg class="pn-arch-chev" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg><span class="pn-sec-title">Archived</span><span class="pn-sec-count"></span>`;
  head.lastChild.textContent = String(count);
  head.addEventListener("click", () => {
    archivedOpen = !archivedOpen;
    try { localStorage.setItem("tabbit-panel-archived", archivedOpen ? "1" : "0"); } catch { /* cosmetic */ }
    renderPanel(lastShown, ctx);
  });
  return head;
}

/**
 * Whether the archived section was left unfolded.
 * @returns {boolean}
 */
function readArchivedOpen() {
  try { return localStorage.getItem("tabbit-panel-archived") === "1"; } catch { return false; }
}

/**
 * A group's ⋯ button: every action the group has, in a menu.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLButtonElement}
 */
function menuButton(g, ctx) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pn-menu-btn";
  btn.setAttribute("aria-label", `More actions for ${g.name}`);
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = ACTION_ICONS.more;
  btn.addEventListener("click", () => openMenu(btn, g, ctx));
  return btn;
}

/** Drag image that shows nothing: the panel draws what's picked up itself. */
const NO_IMAGE = new Image();
NO_IMAGE.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** What's picked up right now, or null. See pickUp. */
let lift = null;

/**
 * Make a tab or a group draggable: onto the drop bar, and for a group in your
 * own order, between the others. A press without moving is still a click; the
 * browser only starts a drag once the pointer moves.
 * @param {HTMLElement} el What gets dragged.
 * @param {() => object} item What it is, read when the drag starts.
 * @param {string} text What a drop outside Tabbit gets (a URL or a name).
 * @param {PanelContext} ctx Actions.
 * @returns {void}
 */
function makeDraggable(el, item, text, ctx) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => {
    e.stopPropagation(); // a tab inside a dragged group is its own drag
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.setDragImage(NO_IMAGE, 0, 0);
    const what = item();
    ctx.startDrag(what);
    pickUp(el, what, e);
  });
  el.addEventListener("dragend", () => {
    const move = putDown();
    ctx.endDrag();
    if (move) moveGroup(...move);
  });
}

/** Every element of a group in the list: its row, or its tree line and tabs. */
function blockOf(id) {
  return [...document.querySelectorAll(`#groups > [data-group-id="${CSS.escape(id)}"]`)];
}

/**
 * Lift a tab or a whole group off the list: a copy follows the pointer, and a
 * group leaves an outlined space behind.
 * @param {HTMLElement} el The element being dragged.
 * @param {object} what What it is (see makeDraggable).
 * @param {DragEvent} e Its dragstart.
 * @returns {void}
 */
function pickUp(el, what, e) {
  const isGroup = what.kind === "group";
  if (isGroup) closeDrop({ focus: false });
  const els = isGroup ? blockOf(what.groupId) : [el];
  const first = els[0].getBoundingClientRect();
  const height = els.at(-1).getBoundingClientRect().bottom - first.top;

  const copy = document.createElement("div");
  copy.className = "pn-lift";
  copy.inert = true;
  copy.style.cssText = `width: ${first.width}px; height: ${height}px`;
  copy.style.setProperty("--g", getComputedStyle(els[0]).getPropertyValue("--g"));
  copy.append(...els.map((x) => x.cloneNode(true)));
  document.body.appendChild(copy);

  const bar = document.getElementById("p-drop");
  // Grabbed where the bar would open, it opens at the top instead: never under
  // the pointer, where letting go would archive.
  bar.classList.toggle("is-top", e.clientY > window.innerHeight - bar.offsetHeight - 8);
  lift = { isGroup, els, copy, bar, height, width: first.width, left: first.left, dx: e.clientX - first.left, dy: e.clientY - first.top, others: null };

  if (isGroup) {
    const wrap = document.getElementById("groups");
    lift.slot = document.createElement("div");
    lift.slot.className = "pn-slot";
    lift.slot.style.cssText = `top: ${first.top - wrap.getBoundingClientRect().top}px; height: ${height}px`;
    wrap.appendChild(lift.slot);
    if (canMove(what)) measureOthers(what.groupId);
  }
  document.addEventListener("dragover", onLiftOver);
  document.addEventListener("drop", onLiftDrop);
  followPointer(e);
  // A tick later: hiding the dragged element now can cancel the drag.
  const held = lift;
  setTimeout(() => {
    if (lift === held) els.forEach((x) => x.classList.add(isGroup ? "is-lifted" : "is-dragging"));
  }, 0);
}

/**
 * Note where the groups sit before any of them moves, so the space opens by
 * where the pointer is and never by how far a row has already slid.
 * @param {string} id The group being moved.
 * @returns {void}
 */
function measureOthers(id) {
  const ids = new Set([...document.querySelectorAll("#groups > [data-group-id]")].map((x) => x.dataset.groupId));
  const scrolled = document.querySelector(".app").scrollTop;
  const blocks = [...ids].filter((x) => originals.has(x) && !originals.get(x).archived).map((x) => {
    const els = blockOf(x);
    return { id: x, els, top: els[0].getBoundingClientRect().top + scrolled, bottom: els.at(-1).getBoundingClientRect().bottom + scrolled };
  });
  lift.from = lift.to = blocks.findIndex((b) => b.id === id);
  lift.own = blocks[lift.from];
  lift.others = blocks.filter((b) => b.id !== id);
  document.getElementById("groups").classList.add("is-sorting");
}

/**
 * Put the copy under the pointer: a tab anywhere, a group up and down only.
 * It stays in view and clear of the drop bar.
 * @param {DragEvent} e
 * @returns {void}
 */
function followPointer(e) {
  const { copy, bar, isGroup, height, width, left, dx, dy } = lift;
  const top = bar.classList.contains("is-top") ? bar.offsetHeight : 0;
  const room = window.innerHeight - bar.offsetHeight + top - height;
  const x = isGroup ? left : Math.max(0, Math.min(e.clientX - dx, window.innerWidth - width));
  copy.style.translate = `${x}px ${Math.max(top, Math.min(e.clientY - dy, room))}px`;
}

/** Follow the pointer, and open the space where a drop would put the group. */
function onLiftOver(e) {
  followPointer(e);
  const onBar = lift.bar.contains(e.target);
  lift.copy.classList.toggle("is-over", onBar);
  if (!lift.others) return;
  if (!onBar) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
  const { others, own, from, height } = lift;
  const y = e.clientY + document.querySelector(".app").scrollTop;
  const to = onBar ? from : others.filter((b) => y > (b.top + b.bottom) / 2).length;
  if (to === lift.to) return;
  lift.to = to;
  others.forEach((b, i) => {
    const by = i >= from && i < to ? -height : i < from && i >= to ? height : 0;
    b.els.forEach((x) => { x.style.translate = by ? `0 ${by}px` : ""; });
  });
  const by = to > from ? others[to - 1].bottom - own.bottom : to < from ? others[to].top - own.top : 0;
  lift.slot.style.translate = `0 ${by}px`;
}

/** Let go over the list: the group goes where the space is. */
function onLiftDrop(e) {
  if (!lift.others || lift.bar.contains(e.target)) return;
  e.preventDefault();
  lift.dropped = true;
}

/**
 * End the lift and put every row back.
 * @returns {[string, string, boolean]|null} The move a drop asked for, as
 *   moveGroup's arguments. Made after the drag ends: redrawing under it would
 *   remove the dragged name, and the browser then never ends that drag.
 */
function putDown() {
  if (!lift) return null;
  const { els, copy, slot, others, own, from, to, dropped } = lift;
  lift = null;
  document.removeEventListener("dragover", onLiftOver);
  document.removeEventListener("drop", onLiftDrop);
  copy.remove();
  slot?.remove();
  els.forEach((x) => x.classList.remove("is-lifted", "is-dragging"));
  document.getElementById("groups").classList.remove("is-sorting");
  others?.forEach((b) => b.els.forEach((x) => { x.style.translate = ""; }));
  if (!dropped || to === from) return null;
  return to > from ? [own.id, others[to - 1].id, true] : [own.id, others[to].id, false];
}

/**
 * Open a menu on right-click (or the menu key / Shift+F10, which put the menu
 * at the focused element rather than a point).
 * @param {HTMLElement} el What was right-clicked.
 * @param {(anchor: HTMLElement|{x: number, y: number}) => void} openMenu Opens the menu.
 * @returns {void}
 */
function onContextMenu(el, openMenu) {
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    // The menu key and Shift+F10 fire it with button 0 (and Chrome gives them
    // the element's own coordinates, not 0,0); a mouse right-click is button 2.
    const fromKeyboard = e.button !== 2;
    openMenu(fromKeyboard ? el : { x: e.clientX, y: e.clientY });
  });
}

/**
 * The footer under the list: how much is saved.
 * @param {import("../lib/models.js").TabGroup[]} shown The listed groups.
 * @returns {HTMLElement}
 */
function footer(shown) {
  const foot = document.createElement("div");
  foot.className = "pn-foot";
  const count = document.createElement("span");
  count.className = "pn-foot-count";
  const tabs = shown.reduce((n, g) => n + g.tabs.length, 0);
  count.textContent = `${shown.length} groups · ${tabs} tabs`;
  foot.appendChild(count);
  return foot;
}

/**
 * One group in the icons layout. Its icons are filled in by layoutIcons once
 * the row is in the page and has a width.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLElement}
 */
function iconRow(g, ctx) {
  const row = document.createElement("div");
  row.className = "pn-group" + (g.archived ? " is-archived" : "");
  row.dataset.groupId = g.id;
  row.style.setProperty("--g", GROUP_COLOR_HEX[g.color] || "var(--text-tertiary)");

  const line = document.createElement("div");
  line.className = "pn-line";

  const name = document.createElement("button");
  name.type = "button";
  name.className = "pn-name";
  name.textContent = g.name;
  name.title = `Open ${g.name}`;
  name.addEventListener("click", () => ctx.openGroup(g.id));
  wireGroupName(name, g, ctx);

  const count = document.createElement("span");
  count.className = "pn-count";
  const done = g.tabs.filter((t) => t.done).length;
  count.textContent = g.deadline != null ? `${done}/${g.tabs.length}` : String(g.tabs.length);

  line.append(name, ...pinMark(g), count, addButton(g, ctx, row), menuButton(g, ctx), clockOf(g));

  const icons = document.createElement("div");
  icons.className = "pn-icons";

  row.append(line, icons);
  row.append(...doneSection(g, ctx, false));
  return row;
}

/**
 * The pin after a pinned group's name. Only a marker: pinning is in the ⋯ menu.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @returns {HTMLElement[]} The marker, or nothing when the group isn't pinned.
 */
function pinMark(g) {
  if (!g.pinned) return [];
  const mark = document.createElement("span");
  mark.className = "pn-pin";
  mark.title = "Pinned";
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", "Pinned");
  mark.innerHTML = ACTION_ICONS.pin;
  return [mark];
}

/**
 * The group's clock and its status word, both painted by lib/departures.js so
 * the once-a-second ticker keeps them current.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @returns {HTMLElement}
 */
function clockOf(g) {
  const time = document.createElement("span");
  time.className = "pn-time";
  const clock = document.createElement("span");
  clock.className = "pn-clock";
  const status = document.createElement("span");
  status.className = "pn-status";
  if (g.deadline != null) {
    paintDeparture(clock, g, "clock");
    paintDeparture(status, g, "flap");
  } else {
    paintVisit(clock, g.lastOpenedAt ?? null, "clock");
    paintVisit(status, g.lastOpenedAt ?? null, "flap");
  }
  time.append(clock, status);
  return time;
}

/**
 * The "+" that adds the page you're on. It checks that page when you reach the
 * group, so it can say up front when the page can't be saved.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {PanelContext} ctx Actions.
 * @param {HTMLElement} row The group's row, whose hover and focus trigger the check.
 * @returns {HTMLButtonElement}
 */
function addButton(g, ctx, row) {
  const add = document.createElement("button");
  add.type = "button";
  add.className = "pn-add";
  add.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  // aria-disabled rather than disabled: it stays focusable, so a keyboard or
  // screen reader user still hears why it does nothing.
  const mark = (ok) => {
    add.setAttribute("aria-disabled", String(!ok));
    add.title = ok ? "Add the page you're on" : "This page can't be saved";
    add.setAttribute("aria-label", ok
      ? `Add the page you're on to ${g.name}`
      : `Add the page you're on to ${g.name}: this page can't be saved`);
  };
  mark(lastSaveable !== false);
  const check = async () => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    lastSaveable = !!active && isSaveableUrl(active.url);
    mark(lastSaveable);
  };
  row.addEventListener("pointerenter", check);
  row.addEventListener("focusin", check);
  add.addEventListener("click", (e) => {
    // The second click of a double click would add the page twice.
    if (e.detail > 1 || add.getAttribute("aria-disabled") === "true") return;
    ctx.addCurrentTab(own(g));
  });
  return add;
}

/**
 * One tab as a site icon: faded when done, ringed when it's next.
 * @param {import("../lib/models.js").TabGroup} g The tab's group.
 * @param {import("../lib/models.js").SavedTab} t The tab.
 * @param {boolean} isNext Whether this is the group's next unfinished tab.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLButtonElement}
 */
export function tabIcon(g, t, isNext, ctx) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pn-icon";
  btn.dataset.tabId = t.id;
  if (t.done) btn.classList.add("is-done");
  if (isNext) btn.classList.add("is-next");
  if (wasJustOpened(t.id)) btn.classList.add("is-opened");
  const host = hostOf(t.url);
  const label = `${t.title || t.url}, ${host}`;
  btn.setAttribute("aria-label", label);
  btn.dataset.tip = isNext ? `${label} · next up` : label;
  btn.appendChild(favOf(t));
  btn.addEventListener("click", () => openWithMark(ctx, g, t));
  onContextMenu(btn, (at) => ctx.tabMenu(at, own(g), t));
  makeDraggable(btn, () => ({ kind: "tab", groupId: g.id, tabId: t.id, done: !!t.done }), t.url, ctx);
  return btn;
}

/**
 * A tab's site icon, or the first letter of its site on the group colour when
 * it has none (or it fails to load).
 * @param {import("../lib/models.js").SavedTab} t The tab.
 * @returns {HTMLElement}
 */
function favOf(t) {
  const letter = () => {
    const span = document.createElement("span");
    span.className = "pn-letter";
    span.textContent = (hostOf(t.url).replace(/^www\./, "")[0] || "?").toUpperCase();
    return span;
  };
  if (!t.favIconUrl) return letter();
  const img = document.createElement("img");
  img.alt = "";
  img.src = t.favIconUrl;
  img.addEventListener("error", () => img.replaceWith(letter()));
  return img;
}

/**
 * Fill every group's icon rows for the list's current width.
 * @returns {void}
 */
function layoutAll() {
  const rows = document.querySelectorAll("#groups .pn-group");
  rows.forEach((row) => {
    const g = drawn.get(row.dataset.groupId);
    if (g) layoutIcons(row, g, lastCtx);
  });
  const first = document.querySelector("#groups .pn-icons");
  laidOutAt = first ? first.clientWidth : 0;
  // A redraw keeps the open dropdown while its group still overflows.
  const keep = openDropId && document.querySelector(`#groups .pn-group[data-group-id="${CSS.escape(openDropId)}"] .pn-more`);
  if (keep) openDrop(openDropId, { focus: false });
  else closeDrop({ focus: false });
}

/**
 * Fill one group's icon rows: as many icons as fit in MAX_ROWS rows, and a
 * "+N" button for the rest when they don't all fit.
 * @param {HTMLElement} row The group's row.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {PanelContext} ctx Actions.
 * @returns {void}
 */
function layoutIcons(row, g, ctx) {
  const box = row.querySelector(".pn-icons");
  const perRow = iconsPerRow(box.clientWidth, ICON, GAP);
  const tabs = listedTabs(g);
  const { visible, hidden } = iconOverflow(tabs.length, perRow, MAX_ROWS, MORE_SLOTS);
  const next = nextUndoneTab(own(g)); // the real group's: a search's copy would pick a later tab
  box.replaceChildren(...tabs.slice(0, visible).map((t) => tabIcon(g, t, t.id === next?.id, ctx)));
  box.hidden = tabs.length === 0;
  if (hidden > 0) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "pn-more";
    more.dataset.hidden = String(hidden);
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-label", `${hidden} more tabs in ${g.name}`);
    more.dataset.visible = String(visible);
    more.innerHTML = `<span>+${hidden}</span><svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
    more.addEventListener("click", () => {
      if (openDropId === g.id) closeDrop();
      else openDrop(g.id);
    });
    box.appendChild(more);
  }
}

/**
 * Re-lay out the icon rows when the panel's width changes (the user drags its
 * edge), once per burst of resizes.
 * @param {HTMLElement} wrap The list.
 * @returns {void}
 */
function watchWidth(wrap) {
  if (resizeWatch) return;
  // A short timer rather than an animation frame: frames don't run while the
  // page is hidden, and a burst of resize events still lays out once.
  let timer = 0;
  resizeWatch = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const first = document.querySelector("#groups .pn-icons");
      if (first && first.clientWidth !== laidOutAt) layoutAll();
    }, 16);
  });
  resizeWatch.observe(wrap);
}

/**
 * Open a group's overflow dropdown: a box under its icon rows, laid over the
 * groups below, holding every icon that didn't fit. Only one is open at a time.
 * @param {string} groupId The group.
 * @param {{focus?: boolean}} [opts] Move focus to the first icon (on a click,
 *   not on a redraw, which must not steal focus).
 * @returns {void}
 */
function openDrop(groupId, { focus = true } = {}) {
  closeDrop({ focus: false });
  const row = document.querySelector(`#groups .pn-group[data-group-id="${CSS.escape(groupId)}"]`);
  const more = row?.querySelector(".pn-more");
  const g = drawn.get(groupId);
  if (!row || !more || !g) return;
  openDropId = groupId;
  more.setAttribute("aria-expanded", "true");

  const drop = document.createElement("div");
  drop.className = "pn-drop";
  drop.dataset.groupId = groupId;
  drop.setAttribute("role", "group");
  drop.setAttribute("aria-label", `More tabs in ${g.name}`);
  const next = nextUndoneTab(own(g));
  const rest = listedTabs(g).slice(Number(more.dataset.visible));
  drop.append(...rest.map((t) => tabIcon(g, t, t.id === next?.id, lastCtx)));
  drop.addEventListener("keydown", onDropKey);
  // Sits directly under the icon rows, as wide as they are.
  const box = row.querySelector(".pn-icons");
  drop.style.top = `${box.offsetTop + box.offsetHeight + 4}px`;
  drop.style.left = `${box.offsetLeft - 6}px`;
  drop.style.width = `${box.offsetWidth + 12}px`;
  row.appendChild(drop);
  document.addEventListener("pointerdown", onOutside, true);
  if (focus) drop.querySelector(".pn-icon")?.focus();
}

/**
 * Close the open overflow dropdown, if any.
 * @param {{focus?: boolean}} [opts] Return focus to its "+N" button.
 * @returns {void}
 */
function closeDrop({ focus = true } = {}) {
  document.removeEventListener("pointerdown", onOutside, true);
  const drop = document.querySelector("#groups .pn-drop");
  const id = openDropId;
  openDropId = null;
  if (!drop && !id) return;
  drop?.remove();
  const more = id && document.querySelector(`#groups .pn-group[data-group-id="${CSS.escape(id)}"] .pn-more`);
  if (more) {
    more.setAttribute("aria-expanded", "false");
    if (focus) more.focus();
  }
}

/**
 * Close the dropdown on a press anywhere outside it and its button.
 * @param {PointerEvent} e The press.
 * @returns {void}
 */
function onOutside(e) {
  if (e.target.closest?.(".pn-drop, .pn-more")) return;
  closeDrop({ focus: false });
}

/**
 * Keys inside the dropdown: arrows move between icons (up and down by a row),
 * Esc closes it.
 * @param {KeyboardEvent} e The key.
 * @returns {void}
 */
function onDropKey(e) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDrop(); return; }
  const icons = [...e.currentTarget.querySelectorAll(".pn-icon")];
  const at = icons.indexOf(document.activeElement);
  if (at === -1) return;
  const tops = icons.map((el) => el.offsetTop);
  const perRow = tops.filter((t) => t === tops[0]).length;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow, ArrowUp: -perRow }[e.key];
  if (!step) return;
  e.preventDefault();
  icons[Math.max(0, Math.min(icons.length - 1, at + step))].focus();
}

// ============================================================
// View menu: layout and order
// ============================================================

/** Whether the View menu has its listeners yet (it outlives renders). */
let toggleWired = false;

/**
 * Wire the View menu's choices, once. A click saves the choice and
 * redraws straight away rather than waiting for the storage echo.
 * @returns {void}
 */
function wireLayoutToggle() {
  if (toggleWired) return;
  toggleWired = true;
  wireOrder();
  document.querySelectorAll("[data-panel-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const layout = btn.dataset.panelLayout;
      if (!lastCtx || lastCtx.settings.panelLayout === layout) return;
      lastCtx.settings.panelLayout = layout;
      renderPanel(lastShown, lastCtx);
      lastCtx.saveSettings({ panelLayout: layout });
    });
  });
}

// ============================================================
// Tree layout (A2)
// ============================================================

/**
 * Render the tree: one line per group, the tabs of open groups underneath.
 * @param {import("../lib/models.js").TabGroup[]} shown The groups to list, already sorted.
 * @param {PanelContext} ctx Actions and settings.
 * @param {import("../lib/models.js").TabGroup[]} [archived] Archived groups, under their fold.
 * @returns {void}
 */
function renderTree(shown, ctx, archived = []) {
  const wrap = document.getElementById("groups");
  wrap.innerHTML = "";
  drawn = new Map([...shown, ...archived].map((g) => [g.id, g]));
  // A search starts with every match open and keeps its own open set, so the
  // toggles still work without touching what's saved as open.
  if (query) searchOpen ??= new Set(shown.map((g) => g.id));
  const open = query ? searchOpen : new Set(ctx.settings.panelOpenIds || []);
  const add = (list) => list.forEach((g) => {
    wrap.appendChild(treeLine(g, open.has(g.id), ctx));
    if (open.has(g.id)) treeTabs(g, ctx).forEach((el) => wrap.appendChild(el));
  });
  appendSections(wrap, shown, ctx, add);
  if (archived.length) {
    wrap.appendChild(archivedHead(archived.length, ctx));
    if (archivedOpen) add(archived);
  }
  if (shown.length) {
    const foot = footer(shown);
    const collapse = document.createElement("button");
    collapse.type = "button";
    collapse.className = "pt-collapse";
    collapse.textContent = "Collapse all";
    collapse.disabled = open.size === 0;
    collapse.addEventListener("click", () => setOpenIds(ctx, []));
    foot.prepend(collapse);
    wrap.appendChild(foot);
  }
}

/**
 * Save which tree groups are open and redraw.
 * @param {PanelContext} ctx Actions and settings.
 * @param {string[]} ids The open groups.
 * @returns {void}
 */
function setOpenIds(ctx, ids) {
  if (query) {
    searchOpen = new Set(ids);
    renderPanel(lastShown, ctx);
    return;
  }
  const kept = ids.filter((id) => originals.has(id)); // forget deleted groups
  ctx.settings.panelOpenIds = kept;
  renderPanel(lastShown, ctx);
  ctx.saveSettings({ panelOpenIds: kept });
}

/**
 * A group's line in the tree: a toggle (chevron, colour, name, count), the
 * hover actions, and its clock.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {boolean} isOpen Whether its tabs are listed.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLElement}
 */
function treeLine(g, isOpen, ctx) {
  const line = document.createElement("div");
  line.className = "pt-group" + (g.archived ? " is-archived" : "");
  line.dataset.groupId = g.id;
  line.style.setProperty("--g", GROUP_COLOR_HEX[g.color] || "var(--text-tertiary)");

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "pt-toggle";
  toggle.setAttribute("aria-expanded", String(isOpen));
  const done = g.tabs.filter((t) => t.done).length;
  toggle.innerHTML = `<svg class="pt-chev" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg><span class="pt-sw" aria-hidden="true"></span><span class="pt-name"></span><span class="pt-count"></span>`;
  toggle.querySelector(".pt-name").textContent = g.name;
  toggle.querySelector(".pt-name").after(...pinMark(g));
  toggle.querySelector(".pt-count").textContent = g.deadline != null ? `${done}/${g.tabs.length}` : String(g.tabs.length);
  toggle.addEventListener("click", () => {
    const ids = new Set(query ? searchOpen : ctx.settings.panelOpenIds || []);
    if (ids.has(g.id)) ids.delete(g.id); else ids.add(g.id);
    setOpenIds(ctx, [...ids]);
  });
  wireGroupName(toggle, g, ctx);

  const page = document.createElement("button");
  page.type = "button";
  page.className = "pt-page";
  page.title = `Open ${g.name}'s page`;
  page.setAttribute("aria-label", `Open ${g.name}'s page`);
  page.innerHTML = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>`;
  page.addEventListener("click", () => ctx.openGroup(g.id));

  const clock = document.createElement("span");
  clock.className = "pt-clock";
  if (g.deadline != null) paintDeparture(clock, g, "short");
  else paintVisit(clock, g.lastOpenedAt ?? null, "short");

  line.append(toggle, addButton(g, ctx, line), page, menuButton(g, ctx), clock);
  return line;
}

/** Search includes finished matches without changing the normal fold state. */
function listedTabs(g) {
  return query.trim() ? g.tabs : g.tabs.filter((t) => !t.done);
}

function doneSection(g, ctx, tree) {
  if (query.trim()) return [];
  const done = g.tabs.filter((t) => t.done);
  if (!done.length) return [];
  const open = doneOpen.has(g.id);
  const fold = document.createElement("button");
  fold.type = "button";
  fold.className = "pn-done";
  fold.dataset.groupId = g.id;
  fold.textContent = `Done (${done.length})`;
  fold.setAttribute("aria-expanded", String(open));
  fold.setAttribute("aria-label", `Done (${done.length}) in ${g.name}`);
  fold.addEventListener("click", () => {
    if (open) doneOpen.delete(g.id); else doneOpen.add(g.id);
    renderPanel(lastShown, ctx);
  });
  if (!open) return [fold];
  if (tree) return [fold, ...done.map((t) => treeTab(g, t, false, ctx))];
  const icons = document.createElement("div");
  icons.className = "pn-icons";
  icons.append(...done.map((t) => tabIcon(g, t, false, ctx)));
  return [fold, icons];
}

/**
 * An open group's tab lines: the first six, then "+ N more" until clicked.
 * @param {import("../lib/models.js").TabGroup} g The group.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLElement[]}
 */
function treeTabs(g, ctx) {
  const next = nextUndoneTab(own(g));
  const all = treeShowAll.has(g.id);
  const tabs = listedTabs(g);
  const listed = all ? tabs : tabs.slice(0, TREE_FIRST);
  const els = listed.map((t) => treeTab(g, t, t.id === next?.id, ctx));
  if (!all && tabs.length > TREE_FIRST) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "pt-more";
    more.dataset.groupId = g.id;
    more.textContent = `+ ${tabs.length - TREE_FIRST} more`;
    more.addEventListener("click", () => { treeShowAll.add(g.id); renderPanel(lastShown, ctx); });
    els.push(more);
  }
  if (!g.tabs.length) {
    const empty = document.createElement("div");
    empty.className = "pt-empty";
    empty.dataset.groupId = g.id;
    empty.textContent = "No tabs yet";
    els.push(empty);
  }
  return [...els, ...doneSection(g, ctx, true)];
}

/**
 * One tab in the tree: icon, title, site, and on hover open / done / remove.
 * @param {import("../lib/models.js").TabGroup} g The tab's group.
 * @param {import("../lib/models.js").SavedTab} t The tab.
 * @param {boolean} isNext Whether it's the group's next unfinished tab.
 * @param {PanelContext} ctx Actions.
 * @returns {HTMLElement}
 */
function treeTab(g, t, isNext, ctx) {
  const row = document.createElement("div");
  row.className = "pt-tab";
  row.dataset.tabId = t.id;
  row.dataset.groupId = g.id;
  row.style.setProperty("--g", GROUP_COLOR_HEX[g.color] || "var(--text-tertiary)");
  if (t.done) row.classList.add("is-done");
  if (isNext) row.classList.add("is-next");
  if (wasJustOpened(t.id)) row.classList.add("is-opened");

  const title = document.createElement("button");
  title.type = "button";
  title.className = "pt-title";
  title.textContent = t.title || t.url;
  title.addEventListener("click", () => openWithMark(ctx, g, t));

  const side = document.createElement("span");
  side.className = isNext ? "pt-next" : "pt-host";
  side.textContent = isNext ? "Next" : hostOf(t.url).replace(/^www\./, "");
  // Shown in place of the site while the row is marked as just opened.
  const opened = document.createElement("span");
  opened.className = "pt-opened";
  opened.setAttribute("aria-hidden", "true");
  opened.textContent = "Opened";

  const acts = document.createElement("span");
  acts.className = "pt-acts";
  const act = (cls, label, svg, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.title = label;
    b.setAttribute("aria-label", `${label}: ${t.title || t.url}`);
    b.innerHTML = svg;
    b.addEventListener("click", fn);
    return b;
  };
  const icon = (d) => `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  acts.append(
    act("pt-open", "Open", icon("M7 17L17 7M9 7h8v8"), () => openWithMark(ctx, g, t)),
    act("pt-done", t.done ? "Mark not done" : "Mark done", icon("M20 6L9 17l-5-5"), () => ctx.toggleDone(own(g), t, !t.done)),
    act("pt-remove", "Remove", icon("M18 6L6 18M6 6l12 12"), () => ctx.removeTab(g.id, t.id)),
  );

  const fav = document.createElement("span");
  fav.className = "pt-fav";
  fav.appendChild(favOf(t));
  row.append(fav, title, side, opened, acts);
  onContextMenu(row, (at) => ctx.tabMenu(at, own(g), t));
  makeDraggable(row, () => ({ kind: "tab", groupId: g.id, tabId: t.id, done: !!t.done }), t.url, ctx);
  return row;
}

// ============================================================
// Search
// ============================================================

/** Whether the search box has its listeners yet. */
let searchWired = false;

/**
 * Wire the header search, once: typing filters (once per burst of keys), Esc
 * clears, and Ctrl/Cmd+K anywhere in the panel jumps to it.
 * @returns {void}
 */
function wireSearch() {
  if (searchWired) return;
  searchWired = true;
  const input = document.getElementById("panel-search");
  let timer = 0;
  input.addEventListener("input", () => {
    query = input.value;
    searchOpen = null;
    clearTimeout(timer);
    timer = setTimeout(() => renderPanel(lastShown, lastCtx), 16);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !input.value) return;
    e.preventDefault();
    e.stopPropagation();
    input.value = "";
    query = "";
    searchOpen = null;
    renderPanel(lastShown, lastCtx);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      input.focus();
      input.select();
    }
  });
}

/**
 * What the list says when a search finds nothing.
 * @returns {void}
 */
function renderNoMatch() {
  const wrap = document.getElementById("groups");
  wrap.innerHTML = "";
  drawn = new Map();
  const p = document.createElement("p");
  p.className = "pn-nomatch";
  p.textContent = "No tabs match";
  wrap.appendChild(p);
}
