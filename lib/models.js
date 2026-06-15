/**
 * @file Data shapes and factory functions for the domain objects (groups,
 * tabs, settings). Building objects only through these factories keeps their
 * shape consistent everywhere.
 * @module lib/models
 */

import { DEFAULT_SETTINGS } from "../config/constants.js";
/**
 * A single tab captured inside a group. Always stored, so the tab can be fully
 * reopened later even after it has been closed.
 * 
 * @typedef {Object} SavedTab
 * @property {string} id              Stable uuid (survives reopen).
 * @property {string} url             The tab's URL.
 * @property {string} title           The tab's title (falls back to the URL).
 * @property {string} favIconUrl      The tab's favicon URL ("" if none).
 * @property {string|null} previewKey Preview cache key (see lib/previews).
 * @property {number|null} lastActive Epoch ms the tab was last active, if known.
 */

/**
 * A named, color-coded collection of saved tabs with an optional deadline.
 * Every group is "saved": its tabs are snapshotted and closed, and reopened on
 * demand. Groups persist until the user deletes them.
 * @typedef {Object} TabGroup
 * @property {string} id            uuid.
 * @property {string} name          Display name.
 * @property {string} color         One of the GROUP_COLORS keys.
 * @property {number} createdAt      Epoch ms the group was created.
 * @property {number|null} deadline  Epoch ms of the deadline, if any.
 * @property {string} reminderMode   Mode key, snapshotted at creation.
 * @property {number} reminderCount  How many reminders to fire.
 * @property {SavedTab[]} tabs       The group's saved tabs.
 * @property {boolean} pinned           Pinned/favourited → sorts to the top.
 * @property {number|null} lastOpenedAt Epoch ms a tab in this group was last reopened.
 * @property {string[]} tags            Free-form labels for filtering.
 * @property {boolean} archived         Archived groups drop out of the main list.
 * @property {number|null} archivedAt   Epoch ms the group was archived, if any.
 */

/**
 * User-configurable defaults.
 * @typedef {Object} Settings
 * @property {string} defaultMode          Default reminder mode key.
 * @property {number} defaultReminderCount Default number of reminders.
 * @property {"thumb"|"compact"|"minimal"} previewStyle How tab previews render:
 *   image thumbnails, favicon + title + meta rows, or favicon + title only.
 * @property {boolean} capturePreviews When false, page screenshots are not
 *   captured as the user browses (saves storage).
 * @property {"thumb"|"compact"|"minimal"} modalTabStyle Group-detail tab list
 *   density: image cards, favicon + title + meta, or favicon + title only.
 * @property {boolean} modalTwoColumn When not "thumb", lay modal tab cards out
 *   two per row across the middle column.
 */



/**
 * Build a {@link SavedTab} from a `chrome.tabs.Tab` (or partial tab data).
 * @param {Partial<chrome.tabs.Tab>} [tab] The source tab.
 * @returns {SavedTab} A fully-formed saved tab with a fresh id.
 */
export function createSavedTab(tab = {}) {
  return {
    id: crypto.randomUUID(),
    url: tab.url ?? "",
    title: tab.title ?? tab.url ?? "Untitled",
    favIconUrl: tab.favIconUrl ?? "",
    previewKey: null,
    addedAt: Date.now(),
    done: false,
    lastOpenedAt: null,
    note: "",
    preDoneIndex: null,
  };
}


/**
 * Build a new {@link TabGroup}, filling unspecified fields from defaults.
 * @param {Object} opts                  Group options.
 * @param {string} opts.name             Display name (required).
 * @param {string} opts.color            Color key (required).
 * @param {SavedTab[]} [opts.tabs]       The group's saved tabs.
 * @param {number|null} [opts.deadline]  Deadline in epoch ms.
 * @param {string} [opts.reminderMode]   Mode key for reminders.
 * @param {number} [opts.reminderCount]  Number of reminders.
 * @returns {TabGroup} A fully-formed group with a fresh id and createdAt.
 */
export function createTabGroup(opts) {
  return {
    id: crypto.randomUUID(),
    name: opts.name,
    color: opts.color,
    createdAt: Date.now(),
    deadline: opts.deadline ?? null,
    reminderMode: opts.reminderMode ?? DEFAULT_SETTINGS.defaultMode,
    reminderCount: opts.reminderCount ?? DEFAULT_SETTINGS.defaultReminderCount,
    tabs: opts.tabs ?? [],
    pinned: false,
    lastOpenedAt: null,
    tags: opts.tags ?? [],
    archived: false,
    archivedAt: null,
  };
}