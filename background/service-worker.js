/**
 * @file The background service worker: the always-available coordinator. It has
 * no DOM and holds no durable in-memory state; it listens for events (install,
 * alarms, messages, tab activity) and reacts, reading and writing everything
 * through the lib modules. Loaded as an ES module (see manifest `"type": "module"`).
 * @module background/service-worker
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS } from "../config/constants.js";
import { getGroup, getGroups, upsertGroup, isAutoArchivable, getSettings } from "../lib/storage.js";
import { scheduleReminders, clearReminders, parseAlarmName } from "../lib/reminders.js";
import { putPreview, previewKeyForUrl, compressPreview } from "../lib/previews.js";

console.log("[Tabbit] service worker booted");

/** Name of the recurring alarm that drives auto-archiving. */
const MAINTENANCE_ALARM = "tabbit-maintenance";
/** How often (minutes) to sweep for groups that should auto-archive. */
const MAINTENANCE_PERIOD_MIN = 60;

/**
 * Sweep all groups and archive the ones that are overdue with every tab done.
 * Each archived group has its pending reminders cleared.
 * @returns {Promise<void>}
 */
async function runMaintenance() {
  const groups = await getGroups();
  for (const g of groups) {
    if (isAutoArchivable(g)) {
      g.archived = true;
      g.archivedAt = Date.now();
      await upsertGroup(g);
      await clearReminders(g.id);
      console.log(`[Tabbit] auto-archived "${g.name}"`);
    }
  }
}

/**
 * Ensure the recurring maintenance alarm exists, then run one sweep now.
 * @returns {Promise<void>}
 */
async function ensureMaintenance() {
  await chrome.alarms.create(MAINTENANCE_ALARM, {
    periodInMinutes: MAINTENANCE_PERIOD_MIN,
  });
  await runMaintenance();
}

/** @type {number} Debounce window (ms) between preview captures. */
const CAPTURE_DEBOUNCE_MS = 800;
/** @type {ReturnType<typeof setTimeout>|null} Pending capture timer. */
let captureTimer = null;

/**
 * Whether a URL can be screenshotted. Browser-internal and store pages cannot.
 * @param {string} url The tab URL.
 * @returns {boolean} True if the page is capturable.
 */
function isCapturable(url) {
  if (!url) return false;
  return /^https?:\/\//.test(url) && !url.startsWith("https://chrome.google.com/webstore");
}

/**
 * Capture the active tab of a window and cache its screenshot (unpinned). All
 * failures are swallowed, since capture is best-effort.
 * @param {number} windowId The window whose active tab to capture.
 * @returns {Promise<void>}
 */
async function captureActiveTab(windowId) {
  let stage = "query";
  try {
    // Respect the user's opt-out: skip all capture when previews are disabled.
    const settings = await getSettings();
    if (!settings.capturePreviews) return;

    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (!tab || !isCapturable(tab.url)) return;

    stage = "capture";
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
      format: "jpeg",
      quality: 60,
    });
    stage = "blob";
    const raw = await (await fetch(dataUrl)).blob();
    stage = "compress";
    const blob = await compressPreview(raw);
    stage = "put";
    const bytes = await putPreview(previewKeyForUrl(tab.url), blob, { pinned: false });
    console.log(`[Tabbit] cached preview (${bytes} B, from ${raw.size} B) for ${tab.url}`);
  } catch (err) {
    console.warn(`[Tabbit] capture failed at ${stage}:`, err?.message ?? err);
  }
}

/**
 * Debounced request to capture a window's active tab, so rapid tab switching
 * only captures the tab the user settles on.
 * @param {number} windowId The window to capture.
 * @returns {void}
 */
function scheduleCapture(windowId) {
  if (captureTimer) clearTimeout(captureTimer);
  captureTimer = setTimeout(() => captureActiveTab(windowId), CAPTURE_DEBOUNCE_MS);
}

/**
 * Seed default settings on install, but only if none exist yet (so an update
 * never clobbers the user's saved settings).
 * @returns {Promise<void>}
 */
async function handleInstalled() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!data[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  await ensureMaintenance();
}

/**
 * Turn a fired reminder alarm into a desktop notification. Ignores alarms that
 * aren't ours or whose group no longer exists.
 * @param {chrome.alarms.Alarm} alarm The alarm that fired.
 * @returns {Promise<void>}
 */
async function handleAlarm(alarm) {
  if (alarm.name === MAINTENANCE_ALARM) {
    await runMaintenance();
    return;
  }

  const parsed = parseAlarmName(alarm.name);
  if (!parsed) return;

  const group = await getGroup(parsed.groupId);
  if (!group) return;

  chrome.notifications.create(`notif-${group.id}-${parsed.index}`, {
    type: "basic",
    iconUrl: "../../icons/icon128.png",
    title: `Reminder: ${group.name}`,
    message: group.deadline
      ? `Deadline is ${new Date(group.deadline).toLocaleString()}.`
      : `Don't forget about "${group.name}".`,
    priority: 2,
  });
}

/**
 * Handle a typed message from a UI surface (popup or options). The UI never
 * schedules alarms itself; it asks the worker to, and the worker replies.
 * @param {{type: string, group?: import("../lib/models.js").TabGroup, groupId?: string}} message The message payload.
 * @param {chrome.runtime.MessageSender} _sender The sender (unused).
 * @param {(response: {ok: boolean, [key: string]: *}) => void} sendResponse Reply callback.
 * @returns {boolean} Always true, to keep the channel open for the async reply.
 */
function handleMessage(message, _sender, sendResponse) {
  (async () => {
    switch (message?.type) {
      case "SCHEDULE_REMINDERS": {
        const times = await scheduleReminders(message.group);
        sendResponse({ ok: true, times });
        break;
      }
      case "CLEAR_REMINDERS": {
        await clearReminders(message.groupId);
        sendResponse({ ok: true });
        break;
      }
      case "OPEN_GROUP_MODAL": {
        await chrome.tabs.create({
          url: chrome.runtime.getURL(`modal/modal.html?groupId=${encodeURIComponent(message.groupId)}`),
        });
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, error: "unknown message type" });
    }
  })();

  return true;
}


// Lifecycle and reminders.
chrome.runtime.onInstalled.addListener(handleInstalled);
chrome.runtime.onStartup.addListener(ensureMaintenance);
chrome.alarms.onAlarm.addListener(handleAlarm);
chrome.runtime.onMessage.addListener(handleMessage);

// Capture previews as the user browses.
chrome.tabs.onActivated.addListener(({ windowId }) => scheduleCapture(windowId));
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.active) scheduleCapture(tab.windowId);
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) scheduleCapture(windowId);
});