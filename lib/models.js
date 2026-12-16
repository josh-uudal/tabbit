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
 * @property {string|null} originalUrl   The URL as first saved, kept once
 *   follow-navigation rewrites `url`, so the change is always revertible.
 * @property {string|null} originalTitle The title that went with `originalUrl`.
 * @property {number|null} syncedAt      Epoch ms `url` was last rewritten by
 *   follow-navigation, or null if it never has been.
 * @property {number} scrollY            Vertical scroll offset (px) the page was
 *   last left at, restored on reopen. Only recorded for groups that follow
 *   navigation. 0 means "top", which is also the default.
 * @property {number|null} scrollPct     How far down the page that offset is,
 *   0–100, or null if never reported. Says "42% read" where pixels can't.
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
 * @property {boolean} archiveUnseen    Auto-archived, and the user hasn't been told yet.
 * @property {number|null} restoredAt   Epoch ms the user last brought it back from the archive.
 * @property {boolean} followNavigation When true, browsing on from a reopened
 *   tab rewrites that saved tab's URL (same site only) and remembers how far
 *   down the page you were — so a group tracks where you got to rather than
 *   where you started.
 * @property {string} repeat            A {@link module:config/constants.REPEATS}
 *   key. Anything but "none" unticks every tab when the period elapses.
 * @property {number|null} lastResetAt  Epoch ms the group last reset, or null
 *   if it never has (the cycle is then measured from `createdAt`).
 */

/**
 * User-configurable defaults.
 * @typedef {Object} Settings
 * @property {string} defaultMode          Default reminder mode key.
 * @property {number} defaultReminderCount Default number of reminders.
 * @property {"dark"|"light"} theme Colour theme of every page.
 * @property {"automatic"|"manual"} panelSort Side panel group sorting.
 * @property {string[]} panelOrder Manual group order shared by both panel layouts.
 * @property {"list"|"switcher"} popupLayout Popup layout: every group with all
 *   its tabs, or one group at a time.
 * @property {"list"|"board"} detailView Detail page: one group in depth, or a
 *   board of several groups side by side.
 * @property {string[]} boardGroupIds Group ids on the board, in display order.
 * @property {string[]} boardCollapsedIds Group ids whose board column is folded
 *   to a spine — still on the board, in order, just not spending width.
 * @property {"thumb"|"compact"|"minimal"} previewStyle Popup tab density:
 *   image tiles, favicon + title + meta, or favicon + title on one line with
 *   the meta in the tooltip.
 * @property {boolean} capturePreviews When false, page screenshots are not
 *   captured as the user browses (saves storage).
 * @property {"timetable"|"thumb"|"compact"|"minimal"} modalTabStyle Group-detail
 *   tab list density: a numbered table (the default), image cards,
 *   favicon + title + meta, or favicon + title only.
 * @property {"comfortable"|"compact"} popupRowStyle Popup board row density:
 *   countdown over status and name over "Next: …", or one line.
 * @property {"comfortable"|"compact"|"minimal"} boardRowStyle Board column row
 *   density: roomy, tighter, or title only. Separate from `modalTabStyle`
 *   because a 300px column and a full-width card list want different answers.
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
    originalUrl: null,
    originalTitle: null,
    syncedAt: null,
    scrollY: 0,
    scrollPct: null,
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
 * @param {boolean} [opts.followNavigation] Opt in to following navigation.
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
    archiveUnseen: false,
    restoredAt: null,
    followNavigation: opts.followNavigation ?? false,
    repeat: opts.repeat ?? "none",
    lastResetAt: null,
  };
}
