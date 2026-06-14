/**
 * @file Small formatting/display helpers shared across every UI surface, so the
 * popup and the group-detail page don't each carry their own drifting copy.
 * @module lib/format
 */

/**
 * Format an epoch timestamp as a short date like "Apr 1".
 * @param {number} ms Epoch ms.
 * @returns {string} The formatted date.
 */
export function formatDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Format a past timestamp as a short relative string like "2h ago".
 * @param {number} ms Epoch ms in the past.
 * @returns {string} The relative time.
 */
export function relativeTime(ms) {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Extract the host from a URL for compact display.
 * @param {string} url The full URL.
 * @returns {string} The host, or the raw URL if it can't be parsed.
 */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Escape a string for safe insertion into innerHTML.
 * @param {string} str The raw string.
 * @returns {string} The escaped string.
 */
export function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Return a URL only if it uses a safe, openable scheme (http/https), else "#".
 * Guards against `javascript:` and other script-y hrefs in saved tabs.
 * @param {string} url The URL to vet.
 * @returns {string} The original URL, or "#" if its scheme isn't allowed.
 */
export function safeHref(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? url : "#";
  } catch {
    return "#";
  }
}
