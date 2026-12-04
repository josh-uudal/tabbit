/**
 * @file Collections — groups with no deadline. A departure counts down; a
 * collection is something you come back to, so what matters is where you left
 * off, which one to pick up next, and what you have forgotten about. Every
 * surface asks this module; none decides for itself. Pure: no DOM, no chrome.
 * @module lib/collections
 */

import { IDLE_AFTER_MS } from "./departures.js";
import { relativeTime } from "./format.js";

/** Longest "left off at" text before it is cut with an ellipsis. */
const LEFT_OFF_MAX = 40;

/** "Chapter 12", "ep. 4", "Vol 3" … — the number is the point. */
const MARKER = /\b(chapter|ch|episode|ep|volume|vol|part|lecture)\.?\s*(\d+(?:\.\d+)?)/i;
/** "#3012" — numbered strips and issues. */
const HASH = /#(\d+)/;
/** How each marker word is written back. */
const MARKER_LABEL = {
  chapter: "Ch.", ch: "Ch.", episode: "Ep.", ep: "Ep.",
  volume: "Vol.", vol: "Vol.", part: "Part", lecture: "Lecture",
};
/** What separates words in a page title. */
const TITLE_SPLIT = /[\s|·–—:\-]+/;

/**
 * Cut text to LEFT_OFF_MAX characters, ending in "…" when it was cut.
 * @param {string} text The text.
 * @returns {string} The text, at most LEFT_OFF_MAX long.
 */
function cap(text) {
  return text.length <= LEFT_OFF_MAX ? text : text.slice(0, LEFT_OFF_MAX - 1).trimEnd() + "…";
}

/**
 * What a followed title says about where you got to: a chapter-style marker if
 * it has one, else the words the title gained since it was saved.
 * @param {string} title The current title.
 * @param {string} originalTitle The title as first saved.
 * @returns {string} The marker or new words, or "" if the title says nothing.
 */
function fromTitle(title, originalTitle) {
  const marker = title.match(MARKER);
  if (marker) return `${MARKER_LABEL[marker[1].toLowerCase()]} ${marker[2]}`;
  const hash = title.match(HASH);
  if (hash) return `#${hash[1]}`;
  const before = new Set(originalTitle.toLowerCase().split(TITLE_SPLIT));
  return title.split(TITLE_SPLIT).filter((w) => w && !before.has(w.toLowerCase())).join(" ");
}

/**
 * Where you left off in a tab: from the page title a followed tab moved on to,
 * else how far down the page you scrolled, else the first line of your note.
 * @param {import("./models.js").SavedTab} tab The tab.
 * @returns {{text: string, source: "title"|"scroll"|"note"}|null} The marker,
 *   or null when nothing says where you were.
 */
export function leftOffAt(tab) {
  if (tab.originalTitle && tab.title !== tab.originalTitle) {
    const text = fromTitle(tab.title ?? "", tab.originalTitle);
    if (text) return { text: cap(text), source: "title" };
  }
  const pct = tab.scrollPct;
  if (pct != null && pct >= 1 && pct <= 99) return { text: `${pct}% read`, source: "scroll" };
  const line = (tab.note ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  if (line) return { text: cap(line), source: "note" };
  return null;
}

/**
 * A collection tab's status: finished, idle (untouched for IDLE_AFTER_MS), or
 * active — "Reading" in a group that follows navigation, "Saved" in one that
 * just keeps bookmarks.
 * @param {import("./models.js").SavedTab} tab The tab.
 * @param {boolean} following Whether its group follows navigation.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {{kind: "finished"|"idle"|"active", label: string}} The status.
 */
export function collectionStatus(tab, following, now = Date.now()) {
  if (tab.done) return { kind: "finished", label: "Finished" };
  if (now - (tab.lastOpenedAt ?? tab.addedAt) >= IDLE_AFTER_MS) return { kind: "idle", label: "Idle" };
  return { kind: "active", label: following ? "Reading" : "Saved" };
}

/**
 * The tab to pick up again: the unfinished one you visited last, or the first
 * unfinished one if you have not opened any.
 * @param {import("./models.js").TabGroup} group The group.
 * @returns {import("./models.js").SavedTab|null} The tab, or null when every
 *   tab is done (or there are none).
 */
export function resumeTab(group) {
  const undone = group.tabs.filter((t) => !t.done);
  const visited = undone.filter((t) => t.lastOpenedAt != null);
  if (visited.length) return visited.reduce((a, b) => (b.lastOpenedAt > a.lastOpenedAt ? b : a));
  return undone[0] ?? null;
}

/**
 * A random tab to open: an unfinished one (any, once all are done), never the
 * one you opened last unless it is the only choice.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {() => number} [random] A [0, 1) source, for tests.
 * @returns {import("./models.js").SavedTab|null} The pick, or null if empty.
 */
export function pickRandom(group, random = Math.random) {
  const undone = group.tabs.filter((t) => !t.done);
  let pool = undone.length ? undone : [...group.tabs];
  const visited = pool.filter((t) => t.lastOpenedAt != null);
  if (pool.length > 1 && visited.length) {
    const last = visited.reduce((a, b) => (b.lastOpenedAt > a.lastOpenedAt ? b : a));
    pool = pool.filter((t) => t !== last);
  }
  if (!pool.length) return null;
  return pool[Math.floor(random() * pool.length)];
}

/**
 * Tabs you have forgotten: unfinished, and not opened (or, if never opened,
 * not saved) for IDLE_AFTER_MS. A visit stamped in the future by another
 * machine's clock is recent, not stale. Shuffled, so the shelf changes.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {number} [now] Epoch ms to measure from.
 * @param {number} [count] How many to return at most.
 * @param {() => number} [random] A [0, 1) source, for tests.
 * @returns {import("./models.js").SavedTab[]} Up to `count` stale tabs.
 */
export function rediscoverPicks(group, now = Date.now(), count = 3, random = Math.random) {
  const stale = group.tabs.filter((t) => !t.done && now - (t.lastOpenedAt ?? t.addedAt) >= IDLE_AFTER_MS);
  for (let i = stale.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [stale[i], stale[j]] = [stale[j], stale[i]];
  }
  return stale.slice(0, count);
}

/**
 * How long a rediscovered tab has waited: "Saved 45d ago · never opened" or
 * "Opened 45d ago".
 * @param {import("./models.js").SavedTab} tab The tab.
 * @returns {string} The line.
 */
export function rediscoverLine(tab) {
  return tab.lastOpenedAt == null
    ? `Saved ${relativeTime(tab.addedAt)} · never opened`
    : `Opened ${relativeTime(tab.lastOpenedAt)}`;
}
