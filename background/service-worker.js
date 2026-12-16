/**
 * @file The background service worker: the always-available coordinator. It has
 * no DOM and holds no durable in-memory state; it listens for events (install,
 * alarms, messages, tab activity) and reacts, reading and writing everything
 * through the lib modules. Loaded as an ES module (see manifest `"type": "module"`).
 * @module background/service-worker
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS } from "../config/constants.js";
import {
  getGroup, getGroups, updateGroup, getSettings,
  isAutoArchivable, isDueForReset, applyRecurringReset,
} from "../lib/storage.js";
import { scheduleReminders, clearReminders, parseAlarmName } from "../lib/reminders.js";
import { putPreview, previewKeyForUrl, compressPreview, unpinPreviews } from "../lib/previews.js";
import { trackTab, getTracked, untrackTab, markRestored } from "../lib/tracking.js";
import { hasSidePanel, applyToolbarAction, registerPanelMenu, PANEL_MENU_ID, openFromShortcut } from "../lib/sidepanel.js";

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
  for (const { id } of (await getGroups()).filter((g) => isDueForReset(g) || isAutoArchivable(g))) {
    let reset = false;
    // Judged again on the stored group: it may have been edited since the
    // sweep began, and writing back the older copy would undo that edit.
    const g = await updateGroup(id, (g) => {
      // Recurring first: a group whose cycle just rolled over is no longer
      // "overdue and all done", so it must not be archived on the same sweep.
      reset = isDueForReset(g);
      if (reset) { applyRecurringReset(g); return; }
      if (!isAutoArchivable(g)) return false;
      g.archived = true;
      g.archivedAt = Date.now();
      g.archiveUnseen = true; // the next surface to open says so
    });
    if (!g) continue;
    await clearReminders(g.id);
    if (reset) {
      if (g.deadline && g.reminderCount > 0) await scheduleReminders(g);
      console.log(`[Tabbit] reset recurring group "${g.name}"`);
    } else {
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
    // A followed tab's current page is the one its group now points at, so pin
    // that capture; every other browse-time capture stays evictable.
    const key = previewKeyForUrl(tab.url);
    const bytes = await putPreview(key, blob, { pinned: await isFollowedPage(tab.id, key) });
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
 * Whether a preview key is the page a followed saved tab currently points at.
 * @param {number} browserTabId The live tab the capture came from.
 * @param {string} key The preview key just captured.
 * @returns {Promise<boolean>} True if this page belongs to a followed tab.
 */
async function isFollowedPage(browserTabId, key) {
  const tracked = await getTracked(browserTabId);
  if (!tracked) return false;
  const group = await getGroup(tracked.groupId);
  const saved = group?.tabs.find((t) => t.id === tracked.tabId);
  if (!saved) return false;
  return (saved.previewKey ?? previewKeyForUrl(saved.url)) === key;
}

/**
 * Remember which saved tab each freshly opened browser tab came from. The UI
 * opens the tabs itself and reports them here, so a worker that is asleep,
 * stale, or erroring can never stop a tab from opening — the worst case is that
 * this group stops following until the next time it's opened.
 * @param {string} groupId The group the tabs were opened from.
 * @param {{browserTabId: number, tabId: string}[]} links The new tabs.
 * @returns {Promise<number>} How many links were recorded.
 */
async function trackOpenedTabs(groupId, links) {
  const group = await getGroup(groupId);
  // Re-check here rather than trusting the caller: the toggle may have been
  // turned off between the tabs opening and this message arriving.
  if (!group?.followNavigation || !Array.isArray(links)) return 0;

  const known = new Set(group.tabs.map((t) => t.id));
  let recorded = 0;
  for (const { browserTabId, tabId } of links) {
    if (typeof browserTabId !== "number" || !known.has(tabId)) continue;
    await trackTab(browserTabId, groupId, tabId);
    recorded += 1;
  }
  return recorded;
}

/**
 * Whether a URL may replace a saved tab's URL. Following is limited to http(s)
 * pages on the same host: moving through a site (chapter 12 → 13) is the
 * progress the user opted into, whereas clicking off to another site is just
 * browsing and must not silently rewrite the group.
 * @param {string} nextUrl The URL the tab navigated to.
 * @param {string} savedUrl The saved tab's current URL.
 * @returns {boolean} True if the saved URL may be rewritten.
 */
function isFollowable(nextUrl, savedUrl) {
  try {
    const next = new URL(nextUrl);
    const saved = new URL(savedUrl);
    return /^https?:$/.test(next.protocol) && next.hostname === saved.hostname;
  } catch {
    return false;
  }
}

/**
 * Follow a tracked tab's navigation back onto its saved tab: rewrite the URL,
 * title, favicon, and preview key so the group points at where the user got to.
 * The first rewrite stashes `originalUrl`, so the change stays revertible no
 * matter how many pages on the user moves through afterwards.
 * @param {number} browserTabId The live tab id.
 * @param {chrome.tabs.TabChangeInfo} changeInfo What changed.
 * @param {chrome.tabs.Tab} tab The updated tab.
 * @returns {Promise<void>}
 */
async function syncTrackedTab(browserTabId, changeInfo, tab) {
  // A URL change is the trigger (History API navigations included, which is how
  // most in-page readers move between chapters). The later "complete" and title
  // events carry the finished page's title and favicon, so they matter too.
  if (changeInfo.url === undefined &&
      changeInfo.title === undefined &&
      changeInfo.status !== "complete") return;

  const tracked = await getTracked(browserTabId);
  if (!tracked) return;

  // One page change fires this handler up to three times — URL, then title, then
  // `complete`. Reading the group outside the lock would let the title run write
  // back a copy taken before the URL run had saved, silently undoing the follow.
  // So the whole read-decide-write happens inside `updateGroup`.
  let dropped = null;
  let followedTo = null;
  let stale = false;

  const stored = await updateGroup(tracked.groupId, (group) => {
    if (!group.followNavigation) { stale = true; return false; }
    const saved = group.tabs.find((t) => t.id === tracked.tabId);
    if (!saved) { stale = true; return false; }

    const nextUrl = changeInfo.url ?? tab.url;
    if (!nextUrl || !isFollowable(nextUrl, saved.url)) return false;

    const nextKey = previewKeyForUrl(nextUrl);
    const prevKey = saved.previewKey ?? previewKeyForUrl(saved.url);
    const movedOn = nextKey !== prevKey;
    const nextTitle = tab.title?.trim() || saved.title;
    if (!movedOn && nextTitle === saved.title) return false;

    if (movedOn) {
      // Only the first move records the origin, so Revert returns to the page the
      // user actually saved rather than to the previous chapter.
      if (!saved.originalUrl) {
        saved.originalUrl = saved.url;
        saved.originalTitle = saved.title;
      }
      saved.url = nextUrl;
      saved.previewKey = nextKey;
      saved.syncedAt = Date.now();
      saved.lastOpenedAt = saved.syncedAt;
      // A new page starts at the top; carrying the old offset over would drop the
      // reader into the middle of a chapter they haven't read.
      saved.scrollY = 0;
      saved.scrollPct = null;
      // Unpinned after the lock releases — the cache is a separate store, and
      // holding a write lock across it would stall every other writer.
      dropped = prevKey;
      followedTo = nextUrl;
    }
    saved.title = nextTitle;
    if (tab.favIconUrl) saved.favIconUrl = tab.favIconUrl;
    return true;
  });

  // A group that no longer follows, or no longer holds this tab, has nothing
  // more to say about it — and neither has one that has been deleted outright,
  // which `updateGroup` reports as a null with no mutator run.
  if (stale || (stored === null && !(await getGroup(tracked.groupId)))) {
    await untrackTab(browserTabId);
    return;
  }
  if (!stored) return;   // read it, decided nothing had changed

  // The page left behind is no longer the group's; let it age out of the cache
  // normally. The new page is pinned by the capture that follows.
  if (dropped) await unpinPreviews([dropped]);
  if (followedTo) console.log(`[Tabbit] followed "${stored.name}" → ${followedTo}`);
}

// ============================================================
// Scroll position — the other half of "where you got to"
// ============================================================

/**
 * Injected into a followed tab to report where the reader is. Runs in the
 * isolated world, so `chrome.runtime` is available but the page's own scripts
 * can't see it. Guarded by a window flag because the injection is re-attempted
 * on every load.
 * @returns {void}
 */
function scrollReporter() {
  if (window.__tabbitScroll) return;
  window.__tabbitScroll = true;
  let timer = null;
  const send = () => {
    try {
      const room = Math.max(1, document.documentElement.scrollHeight - innerHeight);
      const pct = Math.min(100, Math.max(0, Math.round((100 * scrollY) / room)));
      chrome.runtime.sendMessage({ type: "SCROLL_POSITION", y: Math.round(window.scrollY), pct })
        .catch(() => {});
    } catch { /* extension reloaded out from under the page */ }
  };
  addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(send, 400);
  }, { passive: true });
  // pagehide also covers closing the tab, which onRemoved is too late for.
  addEventListener("pagehide", send);
}

/**
 * Injected to put the reader back where they were.
 * @param {number} y The scroll offset to restore.
 * @returns {void}
 */
function scrollRestorer(y) {
  window.scrollTo({ top: y, behavior: "instant" });
}

/**
 * Attach the scroll reporter to a followed tab and, on its first load, restore
 * the saved position. Everything is best-effort: restricted pages reject
 * injection, and a failed scroll restore is not worth surfacing.
 * @param {number} browserTabId The live tab id.
 * @param {chrome.tabs.Tab} tab The loaded tab.
 * @returns {Promise<void>}
 */
async function setUpScroll(browserTabId, tab) {
  const tracked = await getTracked(browserTabId);
  if (!tracked || !/^https?:/.test(tab.url ?? "")) return;

  const group = await getGroup(tracked.groupId);
  if (!group?.followNavigation) return;
  const saved = group.tabs.find((t) => t.id === tracked.tabId);
  if (!saved) return;

  try {
    await chrome.scripting.executeScript({ target: { tabId: browserTabId }, func: scrollReporter });

    // Restore once per open, and only if this is still the page we saved.
    const samePage = previewKeyForUrl(tab.url) === (saved.previewKey ?? previewKeyForUrl(saved.url));
    if (!tracked.restored && samePage && saved.scrollY > 0) {
      await chrome.scripting.executeScript({
        target: { tabId: browserTabId },
        func: scrollRestorer,
        args: [saved.scrollY],
      });
      await markRestored(browserTabId);
      console.log(`[Tabbit] restored scroll ${saved.scrollY}px in "${group.name}"`);
    }
  } catch (err) {
    console.warn("[Tabbit] scroll setup skipped:", err?.message ?? err);
  }
}

/**
 * Record a reported scroll position onto the saved tab it belongs to.
 * @param {number} browserTabId The reporting tab.
 * @param {number} y The scroll offset.
 * @param {number|null} [pct] How far down the page that is, 0–100.
 * @returns {Promise<void>}
 */
async function saveScrollPosition(browserTabId, y, pct = null) {
  const tracked = await getTracked(browserTabId);
  if (!tracked) return;
  // Scroll reports arrive while the follow handler may be mid-write on the same
  // group, so this reads and writes under the same lock rather than around it.
  await updateGroup(tracked.groupId, (group) => {
    if (!group.followNavigation) return false;
    const saved = group.tabs.find((t) => t.id === tracked.tabId);
    if (!saved || (saved.scrollY === y && saved.scrollPct === pct)) return false;
    saved.scrollY = y;
    saved.scrollPct = pct;
  });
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
  await syncSidePanel();
}

/**
 * Point the toolbar button at the popup or the side panel, as the
 * `toolbarAction` setting says, and put "Open side panel" on its right-click
 * menu. Does nothing where the browser has no side panel (Opera GX).
 * @returns {Promise<void>}
 */
async function syncSidePanel() {
  if (!hasSidePanel(chrome)) return;
  const settings = await getSettings();
  await applyToolbarAction(chrome, settings.toolbarAction);
  await registerPanelMenu(chrome);
}

/**
 * Open the side panel in a window. Called straight from a click or key event,
 * with nothing awaited first: Chrome only opens the panel inside the gesture.
 * @param {number|undefined} windowId The window to open it in.
 * @returns {void}
 */
function openSidePanel(windowId) {
  if (windowId == null) return;
  chrome.sidePanel.open({ windowId }).catch((err) => console.warn("[Tabbit] side panel", err));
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
 * @param {chrome.runtime.MessageSender} sender The sender (used to identify the
 *   reporting tab for SCROLL_POSITION).
 * @param {(response: {ok: boolean, [key: string]: *}) => void} sendResponse Reply callback.
 * @returns {boolean} Always true, to keep the channel open for the async reply.
 */
function handleMessage(message, sender, sendResponse) {
  (async () => {
    switch (message?.type) {
      case "SCROLL_POSITION": {
        // Sent by the injected reporter, so the tab id comes from the sender.
        if (sender?.tab?.id != null) await saveScrollPosition(sender.tab.id, message.y, Number.isFinite(message.pct) ? message.pct : null);
        sendResponse({ ok: true });
        break;
      }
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
      case "TRACK_TABS": {
        const recorded = await trackOpenedTabs(message.groupId, message.links);
        sendResponse({ ok: true, recorded });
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

// Side panel: the toolbar setting, the right-click item and the shortcut.
if (hasSidePanel(chrome)) {
  chrome.runtime.onStartup.addListener(syncSidePanel);
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = area === "local" && changes[STORAGE_KEYS.SETTINGS];
    if (change && change.oldValue?.toolbarAction !== change.newValue?.toolbarAction) {
      applyToolbarAction(chrome, change.newValue?.toolbarAction);
    }
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === PANEL_MENU_ID) openSidePanel(tab?.windowId);
  });
  // The toolbar click only reaches here when the button has no popup, which
  // is the side panel setting. Chrome opens the panel itself through
  // openPanelOnActionClick; Brave doesn't always, so open it from the click.
  chrome.action.onClicked.addListener((tab) => openSidePanel(tab?.windowId));
}
// The shortcut opens the side panel, or the popup where there is none (Opera GX).
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "open-side-panel") openFromShortcut(chrome, tab?.windowId);
});
chrome.alarms.onAlarm.addListener(handleAlarm);
chrome.runtime.onMessage.addListener(handleMessage);

// Capture previews as the user browses, and keep followed groups up to date.
chrome.tabs.onActivated.addListener(({ windowId }) => scheduleCapture(windowId));
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.active) scheduleCapture(tab.windowId);
  // Chained, not fired in parallel: setUpScroll asks "is this still the page we
  // saved", which is only true once a followed navigation has written the new
  // URL. Racing them would skip the restore on every followed page.
  syncTrackedTab(tabId, changeInfo, tab).then(() => {
    if (changeInfo.status === "complete") setUpScroll(tabId, tab);
  });
});
chrome.tabs.onRemoved.addListener((tabId) => untrackTab(tabId));
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) scheduleCapture(windowId);
});