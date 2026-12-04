/**
 * @file Pure helpers for the side panel: how many tab icons fit and where the
 * overflow starts, the panel's search filter, and the toolbar button wiring.
 * No DOM and no `chrome` global: the API object is passed in, so all of this
 * runs under node.
 * @module lib/sidepanel
 */

/**
 * How many icons fit across a row.
 * @param {number} width The row's inner width in px.
 * @param {number} [icon=16] Icon size in px.
 * @param {number} [gap=4] Gap between icons in px.
 * @returns {number} Icons per row, at least 1.
 */
export function iconsPerRow(width, icon = 16, gap = 4) {
  const n = Math.floor((width + gap) / (icon + gap));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * Split a group's icons into what shows in its rows and what goes in the
 * overflow dropdown. When there are too many, the last slots of the last row
 * give way to the "+N" button.
 * @param {number} count How many tabs the group has.
 * @param {number} perRow Icons per row.
 * @param {number} [maxRows=2] Rows shown before overflowing.
 * @param {number} [reserve=1] Icon slots the "+N" button takes.
 * @returns {{visible: number, hidden: number}}
 */
export function iconOverflow(count, perRow, maxRows = 2, reserve = 1) {
  const room = perRow * maxRows;
  if (count <= room) return { visible: count, hidden: 0 };
  const visible = Math.max(0, room - reserve);
  return { visible, hidden: count - visible };
}

/**
 * Filter groups by a search query. A group whose name matches keeps all its
 * tabs; otherwise it keeps only the tabs whose title or URL matches, and drops
 * out when none do. Groups are shallow-copied, never mutated.
 * @param {import("./models.js").TabGroup[]} groups The groups to search.
 * @param {string} query What was typed.
 * @returns {import("./models.js").TabGroup[]} The matching groups.
 */
export function filterGroups(groups, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return groups;
  const hit = (s) => (s || "").toLowerCase().includes(q);
  const out = [];
  for (const g of groups) {
    if (hit(g.name)) { out.push(g); continue; }
    const tabs = g.tabs.filter((t) => hit(t.title) || hit(t.url));
    if (tabs.length) out.push({ ...g, tabs });
  }
  return out;
}

/**
 * Whether this browser offers extensions a side panel that Tabbit can open.
 * Opera GX has none; Chrome 114-115 has the panel but no `sidePanel.open`, so
 * the right-click item and the shortcut couldn't open it there.
 * @param {object} api The `chrome` object.
 * @returns {boolean}
 */
export function hasSidePanel(api) {
  return typeof api?.sidePanel?.setPanelBehavior === "function" && typeof api.sidePanel.open === "function";
}

/**
 * Open Tabbit from the keyboard shortcut: the side panel where there is one,
 * otherwise the popup. Nothing is awaited first, because the browser only
 * opens either inside the key press.
 * @param {object} api The `chrome` object.
 * @param {number|undefined} windowId The window the shortcut was pressed in.
 * @returns {void}
 */
export function openFromShortcut(api, windowId) {
  const warn = (err) => console.warn("[Tabbit] shortcut", err);
  if (hasSidePanel(api)) {
    if (windowId != null) api.sidePanel.open({ windowId }).catch(warn);
    return;
  }
  api.action?.openPopup?.()?.catch?.(warn);
}

/**
 * Point the toolbar button at the popup or the side panel. The side panel
 * only opens on click when the action has no popup, so both are set together.
 * A no-op where there is no side panel.
 * @param {object} api The `chrome` object.
 * @param {"popup"|"sidepanel"} mode The `toolbarAction` setting.
 * @returns {Promise<void>}
 */
export async function applyToolbarAction(api, mode) {
  if (!hasSidePanel(api)) return;
  const panel = mode === "sidepanel";
  await api.action.setPopup({ popup: panel ? "" : "popup/popup.html" });
  await api.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel });
}

/** The right-click item on the toolbar icon that opens the side panel. */
export const PANEL_MENU_ID = "open-side-panel";

/**
 * Put "Open side panel" on the toolbar icon's right-click menu. Menus outlive
 * a browser restart, so the old one is cleared first rather than duplicated.
 * A no-op where there is no side panel.
 * @param {object} api The `chrome` object.
 * @returns {Promise<void>}
 */
export async function registerPanelMenu(api) {
  if (!hasSidePanel(api)) return;
  await api.contextMenus.removeAll();
  api.contextMenus.create({ id: PANEL_MENU_ID, title: "Open side panel", contexts: ["action"] });
}
