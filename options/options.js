/**
 * @file The extension's options page. Holds the theme, what the toolbar
 * button opens, backup, a toggle to stop capturing page screenshots (to save
 * storage) and a button to clear the cached previews on demand.
 * @module options/options
 */

import { getSettings, updateSettings, exportData, importData } from "../lib/storage.js";
import { getTotalCacheBytes, clearCache, formatBytes } from "../lib/previews.js";
import { hasSidePanel } from "../lib/sidepanel.js";

const captureEl = document.getElementById("opt-capture");
const cacheEl = document.getElementById("opt-cache-total");
const clearBtn = document.getElementById("opt-clear");
const closeBtn = document.getElementById("opt-close");
const exportBtn = document.getElementById("opt-export");
const importBtn = document.getElementById("opt-import");
const importFile = document.getElementById("opt-import-file");

/** Repaint the cached-preview total. */
async function refreshCacheTotal() {
  cacheEl.textContent = formatBytes(await getTotalCacheBytes());
}

let toastTimer;
/**
 * Show a transient confirmation toast.
 * @param {string} message The message to show.
 * @returns {void}
 */
function toast(message) {
  const el = document.getElementById("opt-toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2000);
}

/** Download all groups + settings as a timestamped JSON backup. */
async function onExport() {
  const data = await exportData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = url;
  a.download = `tabbit-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Backup exported");
}

/**
 * Read the chosen backup file and merge it into storage.
 * @param {Event} e The file input change event.
 * @returns {Promise<void>}
 */
async function onImportFile(e) {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  input.value = ""; // allow re-importing the same file later
  if (!file) return;
  try {
    const payload = JSON.parse(await file.text());
    const { imported } = await importData(payload);
    toast(`Imported ${imported} group${imported === 1 ? "" : "s"}`);
  } catch (err) {
    toast(err?.message ?? "Import failed");
  }
}

/**
 * Wire a two-way choice as a radio group: only the chosen option is in the tab
 * order, and the arrow keys move between options, picking as they go.
 * @param {string} key The data attribute holding each button's value, camelCase.
 * @param {string} current The saved value.
 * @param {(value: string) => Promise<void>} onPick Saves a new value.
 * @returns {(value: string) => void} Reflect a saved choice without writing it back.
 */
function wireChoice(key, current, onPick) {
  const attr = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const buttons = [...document.querySelectorAll(`[data-${attr}]`)];
  const reflect = (value) => buttons.forEach((b) => {
    const on = b.dataset[key] === value;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  const pick = (b) => { reflect(b.dataset[key]); return onPick(b.dataset[key]); };
  reflect(current);
  buttons.forEach((b, i) => {
    b.addEventListener("click", () => pick(b));
    b.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const to = buttons[(i + step + buttons.length) % buttons.length];
      to.focus();
      pick(to);
    });
  });
  return reflect;
}

/**
 * The Toolbar button card: popup or side panel. Shown only where the browser
 * gives extensions a side panel; the service worker applies the change.
 * @param {"popup"|"sidepanel"} current The saved choice.
 * @returns {void}
 */
function wireToolbarSetting(current) {
  if (!hasSidePanel(chrome)) return;
  document.getElementById("opt-toolbar-card").hidden = false;
  showShortcut();
  wireChoice("toolbar", current === "sidepanel" ? "sidepanel" : "popup", async (value) => {
    await updateSettings({ toolbarAction: value });
    toast(value === "sidepanel" ? "The Tabbit icon now opens the side panel" : "The Tabbit icon now opens the popup");
  });
}

/**
 * Say which keys open Tabbit, as the browser has them: the user may have
 * changed the shortcut, or a clash may have left it unset.
 * @returns {Promise<void>}
 */
async function showShortcut() {
  const commands = await chrome.commands?.getAll?.().catch(() => []) ?? [];
  const keys = commands.find((c) => c.name === "open-side-panel")?.shortcut;
  document.getElementById("opt-toolbar-shortcut").textContent = keys ? `, or press ${keys}` : "";
}

/** Load settings, reflect them, and wire the controls. */
async function init() {
  const settings = await getSettings();
  captureEl.checked = !!settings.capturePreviews;
  await refreshCacheTotal();

  wireToolbarSetting(settings.toolbarAction);
  // lib/theme.js repaints every open page when the setting changes.
  const themeName = (value) => value === "light" ? "light" : "dark";
  const reflectTheme = wireChoice("themeChoice", themeName(settings.theme), (theme) => updateSettings({ theme }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) reflectTheme(themeName(changes.settings.newValue?.theme));
  });

  captureEl.addEventListener("change", async () => {
    await updateSettings({ capturePreviews: captureEl.checked });
    toast(captureEl.checked ? "Preview capture on" : "Preview capture off");
  });

  exportBtn.addEventListener("click", onExport);
  importBtn.addEventListener("click", () => importFile.click());
  importFile.addEventListener("change", onImportFile);

  clearBtn.addEventListener("click", async () => {
    clearBtn.disabled = true;
    await clearCache();
    await refreshCacheTotal();
    clearBtn.disabled = false;
    toast("Preview cache cleared");
  });

  closeBtn.addEventListener("click", async () => {
    // Close the actual options tab (window.close may be blocked for tabs the
    // script didn't open), falling back to window.close().
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id != null) chrome.tabs.remove(tab.id);
    else window.close();
  });
}

init();
