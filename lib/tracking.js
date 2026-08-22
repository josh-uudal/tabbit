/**
 * @file The follow-navigation link map: which browser tab was opened from which
 * saved tab. Backed by `chrome.storage.session`, so the map survives a
 * service-worker restart but is dropped when the browser closes — which is
 * exactly right, since browser tab ids don't survive a restart either. Only
 * tabs from groups with `followNavigation` on are ever recorded, so the map
 * stays empty for everyone else.
 *
 * Split by context: the worker owns the map itself ({@link trackTab},
 * {@link getTracked}, {@link untrackTab}); the UI opens tabs through
 * {@link openTrackedTabs}, which reports the new tabs to the worker but only
 * when the group actually follows. A group that doesn't follow never talks to
 * the worker at all, so opening a tab can't fail on the worker being asleep,
 * stale, or broken.
 * @module lib/tracking
 */

/** Key holding the whole map inside `chrome.storage.session`. */
const SESSION_KEY = "trackedTabs";

/**
 * A link from a live browser tab back to the saved tab it was opened from.
 * @typedef {Object} TrackedTab
 * @property {string} groupId The owning group's id.
 * @property {string} tabId   The {@link module:lib/models.SavedTab} id.
 * @property {boolean} [restored] Whether the saved scroll position has already
 *   been applied to this browser tab. Restoring is a once-per-open action —
 *   without this flag every in-page navigation would yank you back.
 */

/**
 * Read the whole map.
 * @returns {Promise<Object<string, TrackedTab>>} Browser tab id → tracked tab.
 */
async function readMap() {
  const data = await chrome.storage.session.get(SESSION_KEY);
  return data[SESSION_KEY] ?? {};
}

/**
 * Replace the whole map.
 * @param {Object<string, TrackedTab>} map The map to store.
 * @returns {Promise<void>}
 */
async function writeMap(map) {
  await chrome.storage.session.set({ [SESSION_KEY]: map });
}

/**
 * Record that a browser tab was opened from a saved tab, so later navigations
 * in that tab can be followed back to the group.
 * @param {number} browserTabId The live `chrome.tabs.Tab` id.
 * @param {string} groupId The owning group's id.
 * @param {string} savedTabId The saved tab's id.
 * @returns {Promise<void>}
 */
export async function trackTab(browserTabId, groupId, savedTabId) {
  const map = await readMap();
  map[browserTabId] = { groupId, tabId: savedTabId };
  await writeMap(map);
}

/**
 * Look up the saved tab a browser tab was opened from.
 * @param {number} browserTabId The live tab id.
 * @returns {Promise<TrackedTab|null>} The link, or null if untracked.
 */
export async function getTracked(browserTabId) {
  const map = await readMap();
  return map[browserTabId] ?? null;
}

/**
 * Note that this browser tab has had its saved scroll position applied, so it
 * isn't scrolled again on later navigations.
 * @param {number} browserTabId The live tab id.
 * @returns {Promise<void>}
 */
export async function markRestored(browserTabId) {
  const map = await readMap();
  if (!map[browserTabId]) return;
  map[browserTabId].restored = true;
  await writeMap(map);
}

/**
 * Forget a browser tab (it closed, or its group stopped following).
 * @param {number} browserTabId The live tab id.
 * @returns {Promise<void>}
 */
export async function untrackTab(browserTabId) {
  const map = await readMap();
  if (!(browserTabId in map)) return;
  delete map[browserTabId];
  await writeMap(map);
}

/**
 * Reopen saved tabs from a UI surface and, for a group that follows navigation,
 * tell the worker which saved tab each new browser tab came from.
 *
 * Opening never depends on the worker: the tabs are created locally first, and
 * a failed or ignored TRACK_TABS message costs this group its following until
 * the next open — it can't stop a tab from opening.
 * @param {import("./models.js").TabGroup} group The owning group.
 * @param {import("./models.js").SavedTab[]} tabs The saved tabs to open.
 * @returns {Promise<void>}
 */
export async function openTrackedTabs(group, tabs) {
  const links = [];
  for (const saved of tabs) {
    // One unopenable URL must not abandon the rest of an "Open all".
    try {
      const created = await chrome.tabs.create({ url: saved.url, active: false });
      links.push({ browserTabId: created.id, tabId: saved.id });
    } catch (err) {
      console.warn(`[Tabbit] could not open ${saved.url}:`, err?.message ?? err);
    }
  }
  if (!group.followNavigation || links.length === 0) return;

  try {
    await chrome.runtime.sendMessage({ type: "TRACK_TABS", groupId: group.id, links });
  } catch (err) {
    console.warn("[Tabbit] could not register follow tracking:", err?.message ?? err);
  }
}
