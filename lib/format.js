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
 * Extract a short source label from a URL for compact display: the host for web
 * pages, and the file name for `file:` URLs — those have no host at all, so
 * without this a saved local file renders as a blank subtitle, and every local
 * file looks identical to every other one.
 * @param {string} url The full URL.
 * @returns {string} The host or file name, or the raw URL if it can't be parsed.
 */
export function hostOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === "file:" ? fileNameOf(u) : u.host;
  } catch {
    return url;
  }
}

/**
 * Last path segment of a `file:` URL, for use as its display name.
 * @param {URL} u A parsed file: URL.
 * @returns {string} The file name, or "Local file" for a bare directory path.
 */
function fileNameOf(u) {
  const segments = u.pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? "";
  try {
    return decodeURIComponent(last) || "Local file";
  } catch {
    return last || "Local file";
  }
}

/**
 * Escape a string for safe insertion into innerHTML — as text or inside a
 * quoted attribute, so quotes are escaped too: a page title with a `"` in it
 * must not be able to close an attribute and add its own.
 * @param {string} str The raw string.
 * @returns {string} The escaped string.
 */
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Convert an epoch ms (or null) to a `<input type="datetime-local">` value.
 * @param {number|null} ms Epoch ms.
 * @returns {string} The input value, or "".
 */
export function toLocalDatetimeInput(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** @type {Set<string>} Schemes {@link safeHref} will hand back unchanged. */
const SAFE_PROTOCOLS = new Set(["http:", "https:", "file:"]);

/**
 * Return a URL only if it uses a safe, openable scheme (http/https/file), else
 * "#". Guards against `javascript:`, `data:` and other script-y hrefs in saved
 * tabs. `file:` is allowed because saved local files are meant to be reopened —
 * whether the click lands is up to the browser's "Allow access to file URLs"
 * setting, but the href itself is inert.
 * @param {string} url The URL to vet.
 * @returns {string} The original URL, or "#" if its scheme isn't allowed.
 */
export function safeHref(url) {
  try {
    return SAFE_PROTOCOLS.has(new URL(url).protocol) ? url : "#";
  } catch {
    return "#";
  }
}

/**
 * Whether a browser tab is worth offering in a save picker. Web pages and local
 * files both survive being closed and reopened from a saved URL; `chrome://`,
 * `about:` and extension pages do not, so saving one would write a row that can
 * never be restored.
 * @param {string} url The tab URL.
 * @returns {boolean} True if the URL can be saved and later reopened.
 */
export function isSaveableUrl(url) {
  return /^(https?|file):/.test(url ?? "");
}
