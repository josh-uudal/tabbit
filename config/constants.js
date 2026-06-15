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
 * A selectable tab group color.
 * @typedef {Object} GroupColor
 * @property {string} key Stable color identifier.
 * @property {string} hex Hex value used to render the group's color dot.
 */

/**
 * Tab group colors used as visual labels in Tabbit.
 * @readonly
 * @type {GroupColor[]}
 */
export const GROUP_COLORS = [
  { key: "blue",   hex: "#3B82F6" },
  { key: "red",    hex: "#EF4444" },
  { key: "yellow", hex: "#F59E0B" },
  { key: "green",  hex: "#10B981" },
  { key: "pink",   hex: "#EC4899" },
  { key: "purple", hex: "#8B5CF6" },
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
 * The UI accent color (indigo). Reserved for the interface, so it is
 * deliberately not offered as a tab group color (group-purple #8B5CF6 is a
 * different, warmer hue).
 * @readonly
 * @type {string}
 */
export const ACCENT = "#6366F1";

/**
 * Default settings written on install.
 * @readonly
 * @type {import("../lib/models.js").Settings}
 */
export const DEFAULT_SETTINGS = {
  defaultMode: MODES.consistency.key,
  defaultReminderCount: 3,
  // How tab previews render. "thumb": image thumbnails. "compact": favicon +
  // title + metadata rows. "minimal": favicon + title only (one line), with the
  // metadata revealed on hover.
  previewStyle: "thumb",
  // When false, the service worker stops capturing page screenshots as you
  // browse — saves storage at the cost of image thumbnails.
  capturePreviews: true,
  // Modal (group-detail) tab list density: "thumb" (image cards), "compact"
  // (favicon + title + meta), or "minimal" (favicon + title only, meta on
  // hover). Optionally lay non-thumb cards out two-per-row.
  modalTabStyle: "thumb",
  modalTwoColumn: false,
};

/**
 * Preview styles in cycle order, used by the popup's preview-style toggle.
 * @readonly
 * @type {ReadonlyArray<"thumb"|"compact"|"minimal">}
 */
export const PREVIEW_STYLES = ["thumb", "compact", "minimal"];

/**
 * Keys used in `chrome.storage.local`.
 * @readonly
 * @enum {string}
 */
export const STORAGE_KEYS = {
  SETTINGS: "settings",
  GROUPS: "groups",
};