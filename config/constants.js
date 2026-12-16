/**
 * @file Shared constants used across the service worker and every UI surface.
 * @module config/constants
 */

/**
 * A reminder mode.
 * @typedef {Object} Mode
 * @property {string} key         Stable identifier, snapshotted onto a group.
 * @property {string} label       Human-readable name shown in the UI.
 * @property {string} description Tooltip text explaining when reminders fire.
 * @property {number} exponent    Curve exponent that shapes WHEN reminders land.
 */

/**
 * Reminder modes. The `exponent` shapes when reminders cluster across the time
 * between creation and the deadline (see {@link module:lib/reminders}):
 * quick clusters early, consistency spreads evenly, procrastinator clusters late.
 * @readonly
 * @type {Object<string, Mode>}
 */
export const MODES = {
  procrastinator: {
    key: "procrastinator",
    label: "Procrastinator",
    description: "Reminders cluster close to the deadline — quiet early, urgent late.",
    exponent: 0.5,
  },
  consistency: {
    key: "consistency",
    label: "Consistency",
    description: "Reminders are spread evenly between now and the deadline.",
    exponent: 1,
  },
  quick: {
    key: "quick",
    label: "Quick",
    description: "Reminders cluster early — nudges you to finish well before the deadline.",
    exponent: 2,
  },
};

/**
 * How often a group unticks itself.
 * @typedef {Object} Repeat
 * @property {string} key          Stable identifier stored on the group.
 * @property {string} label        Human-readable name shown in the UI.
 * @property {number} [ms]         Fixed period in ms, when it is a fixed one.
 * @property {number} [months]     Calendar months, for periods that aren't fixed.
 */

/**
 * Repeat cycles for a group. A recurring group clears every tab's done flag
 * when its period elapses and rolls its deadline forward — a weekly reading
 * list starts fresh each week instead of being manually unticked.
 * @readonly
 * @type {Object<string, Repeat>}
 */
export const REPEATS = {
  none:    { key: "none",    label: "Never" },
  daily:   { key: "daily",   label: "Daily",   ms: 24 * 60 * 60 * 1000 },
  weekly:  { key: "weekly",  label: "Weekly",  ms: 7 * 24 * 60 * 60 * 1000 },
  monthly: { key: "monthly", label: "Monthly", months: 1 },
};

/**
 * A selectable tab group color.
 * @typedef {Object} GroupColor
 * @property {string} key   Stable color identifier, stored on groups.
 * @property {string} label Name shown and announced for the swatch.
 * @property {string} hex   Hex value used to render the group's color dot.
 */

/**
 * Tab group colors used as visual labels in Tabbit.
 * @readonly
 * @type {GroupColor[]}
 */
export const GROUP_COLORS = [
  { key: "blue",   label: "Blue",   hex: "#5B9BFF" },
  { key: "red",    label: "Red",    hex: "#E5484D" },
  // "yellow" renders cyan: amber is the accent now, and a yellow label beside
  // an amber "due soon" label reads as the same thing. The key stays, so saved
  // groups keep their colour without a migration.
  { key: "yellow", label: "Cyan",   hex: "#2FC1D3" },
  { key: "green",  label: "Green",  hex: "#59C96B" },
  { key: "pink",   label: "Pink",   hex: "#F06BA8" },
  { key: "purple", label: "Purple", hex: "#A78BFA" },
];

/**
 * Lookup map from a color key to its hex value.
 * @readonly
 * @type {Object<string, string>}
 */
export const GROUP_COLOR_HEX = Object.fromEntries(
  GROUP_COLORS.map((c) => [c.key, c.hex])
);

/**
 * The UI accent (amber). Reserved for actions and the "due soon" status, so it
 * is deliberately not offered as a group color.
 * @readonly
 * @type {string}
 */
export const ACCENT = "#FFB000";

/**
 * Default settings written on install.
 * @readonly
 * @type {import("../lib/models.js").Settings}
 */
export const DEFAULT_SETTINGS = {
  defaultMode: MODES.consistency.key,
  defaultReminderCount: 3,
  // "dark" or "light"; put on every page by lib/theme.js.
  theme: "dark",
  // Popup layout: "list" (every group, all tabs) or "switcher" (one group).
  popupLayout: "list",
  // Board row density in the popup's list layout: "comfortable" (countdown
  // over status, name over what's next) or "compact" (one line per group).
  popupRowStyle: "comfortable",
  // Detail page: "list" (one group in depth) or "board" (several groups side by
  // side). The board's contents are a personal arrangement, so they persist as
  // an ordered list of group ids rather than as coordinates — an order survives
  // a window resize, positions don't.
  detailView: "list",
  boardGroupIds: [],
  // Board columns folded to a spine. A parked group keeps its place in the
  // order without spending width, so a wide board stays reachable without
  // horizontal scrolling.
  boardCollapsedIds: [],
  // Popup tab density, applied to whichever layout is showing. "thumb": image
  // tiles. "compact": favicon + title + meta. "minimal": favicon + title on one
  // line, with the meta in the row's tooltip.
  previewStyle: "compact",
  // When false, the service worker stops capturing page screenshots as you
  // browse — saves storage at the cost of image thumbnails.
  capturePreviews: true,
  // Group-detail tab list density: "timetable" (No. / tab / saved / status
  // rows — the default), "thumb" (image cards), "compact" (favicon + title +
  // meta), or "minimal" (favicon + title only, meta on hover).
  modalTabStyle: "timetable",
  // Board column row density: "comfortable" (as the list view's rows have
  // always been), "compact" (tighter, smaller favicon), or "minimal" (title
  // only). A column is a fixed 300px in a sideways-scrolling row, so density
  // here buys rows on screen rather than detail per row.
  boardRowStyle: "comfortable",
  // What the toolbar button opens: "popup" or "sidepanel" (where the browser
  // has a side panel for extensions; Opera GX doesn't, and always gets the popup).
  toolbarAction: "popup",
  // Side panel layout: "icons" (two lines per group: name, then a row of tab
  // icons) or "tree" (one line per group, tabs listed under the open ones).
  panelLayout: "icons",
  panelSort: "automatic",
  panelOrder: [],
  // Groups left open in the side panel's tree layout.
  panelOpenIds: [],
};

/**
 * Tab-list densities in cycle order, used by the detail page's density toggle.
 * @readonly
 * @type {ReadonlyArray<"thumb"|"compact"|"minimal">}
 */
export const PREVIEW_STYLES = ["thumb", "compact", "minimal"];

/**
 * Group-page tab densities in cycle order. The popup keeps PREVIEW_STYLES;
 * the detail page adds the timetable — No. / tab / saved / status — first,
 * because it is the default and shows the most.
 * @readonly
 * @type {string[]}
 */
export const MODAL_TAB_STYLES = ["timetable", "thumb", "compact", "minimal"];

/**
 * Board row densities in cycle order. A separate scale from {@link
 * PREVIEW_STYLES}: a board row has never carried a thumbnail, so the steps are
 * about how much vertical room a row spends, not what it shows.
 * @readonly
 * @type {ReadonlyArray<"comfortable"|"compact"|"minimal">}
 */
export const BOARD_ROW_STYLES = ["comfortable", "compact", "minimal"];

/**
 * Below this width the board shows one column at a time: a full-width column
 * plus spines, rather than a sideways scroll through columns that don't fit.
 * Matches the `max-width: 720px` breakpoint in the detail page's stylesheet.
 * @readonly
 * @type {number}
 */
export const BOARD_NARROW_PX = 720;

/**
 * Keys used in `chrome.storage.local`.
 * @readonly
 * @enum {string}
 */
export const STORAGE_KEYS = {
  SETTINGS: "settings",
  GROUPS: "groups",
};
