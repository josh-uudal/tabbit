/**
 * @file Deadline status for a group: overdue, due soon (within a day), on
 * track, done (every tab done) or no deadline at all — plus the strings each
 * surface shows for it. One source, so the popup, the rail, the board and the
 * header can never disagree about how late something is. The code still calls
 * these departures (delayed, boarding, ontime, departed); people never see
 * those words. The pure half is below; the DOM half (painting and re-ticking)
 * follows.
 * @module lib/departures
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Inside this window a group is due soon rather than on track. */
export const BOARDING_WINDOW_MS = DAY;

/**
 * The status words.
 * @readonly
 * @type {Object<string, string>}
 */
export const FLAP_LABELS = {
  delayed: "Overdue",
  boarding: "Due soon",
  ontime: "On track",
  departed: "Done",
  none: "No deadline",
};

/**
 * A group's departure status and every string a surface needs for it.
 * @typedef {Object} Departure
 * @property {"delayed"|"boarding"|"ontime"|"departed"|"none"} kind Status.
 * @property {string} flap   Status word.
 * @property {string} clock  Full text: "17h 58m", "3d 23h", "1d 2h late".
 * @property {string} short  Compact text for lists: "17h", "3d", "1d late".
 * @property {string} spoken A sentence for assistive tech and tooltips.
 */

/**
 * A count with its unit, pluralised.
 * @param {number} n The count.
 * @param {string} unit The singular unit.
 * @returns {string} e.g. "1 day", "3 hours".
 */
function plural(n, unit) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * A duration in words: days and hours past a day, else hours and minutes.
 * @param {number} ms A non-negative duration.
 * @returns {string} e.g. "1 day 2 hours", "17 hours 58 minutes".
 */
function spanWords(ms) {
  const mins = Math.floor(ms / MINUTE);
  if (mins < 1) return "less than a minute";
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) {
    return hours % 24 ? `${plural(days, "day")} ${plural(hours % 24, "hour")}` : plural(days, "day");
  }
  if (hours >= 1) {
    return mins % 60 ? `${plural(hours, "hour")} ${plural(mins % 60, "minute")}` : plural(hours, "hour");
  }
  return plural(mins, "minute");
}

/**
 * Full and compact text for a span. Past ten days the hours stop mattering,
 * and dropping them keeps a far-off clock from outgrowing its column.
 * @param {number} ms A non-negative duration.
 * @returns {{clock: string, short: string}} e.g. {clock: "3d 23h", short: "3d"}.
 */
function spanText(ms) {
  const mins = Math.floor(ms / MINUTE);
  const hours = Math.floor(ms / HOUR);
  const days = Math.floor(ms / DAY);
  const pair = (big, rest, unit) => ({ clock: rest ? `${big} ${rest}${unit}` : big, short: big });
  if (days >= 1) return pair(`${days}d`, days < 10 ? hours % 24 : 0, "h");
  if (hours >= 1) return pair(`${hours}h`, mins % 60, "m");
  const short = mins < 1 ? "<1m" : `${mins}m`;
  return { clock: short, short };
}

/**
 * Assemble a Departure.
 * @param {Departure["kind"]} kind The status.
 * @param {{clock: string, short: string}} text Its full and compact text.
 * @param {string} spoken Sentence for assistive tech.
 * @returns {Departure} The departure.
 */
function make(kind, text, spoken) {
  return { kind, flap: FLAP_LABELS[kind], ...text, spoken };
}

/**
 * The departure status for a deadline.
 * @param {{deadline: number|null, allDone?: boolean}} source The deadline
 *   (epoch ms or null) and whether every tab is done.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Departure} The status and its strings.
 */
export function departureStatus({ deadline, allDone = false }, now = Date.now()) {
  // Anything that isn't a real time (null, a stray string from an import) has
  // no deadline — never a countdown reading NaN.
  if (!Number.isFinite(deadline)) return make("none", { clock: "—", short: "—" }, "No deadline");
  // Finished work is done, however late it was — calling it overdue would
  // nag about something there is nothing left to do for.
  if (allDone) return make("departed", { clock: "Done", short: "Done" }, "Every tab is done");

  const remaining = deadline - now;
  if (remaining <= 0) {
    const { clock, short } = spanText(-remaining);
    return make("delayed", { clock: `${clock} late`, short: `${short} late` }, `Overdue by ${spanWords(-remaining)}`);
  }
  return make(remaining < BOARDING_WINDOW_MS ? "boarding" : "ontime",
    spanText(remaining), `Due in ${spanWords(remaining)}`);
}

/**
 * Whether a group has tabs and every one of them is done. An empty group has
 * done nothing, so it is not "all done".
 * @param {import("./models.js").TabGroup} group The group.
 * @returns {boolean} True when there is at least one tab and none is undone.
 */
export function isAllDone(group) {
  return group.tabs.length > 0 && group.tabs.every((t) => t.done);
}

/**
 * The departure status for a group.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Departure} The status and its strings.
 */
export function groupDeparture(group, now = Date.now()) {
  return departureStatus({ deadline: group.deadline ?? null, allDone: isAllDone(group) }, now);
}

/**
 * The exact moment a group is due, as a label: "Due Sat 3 Oct, 08:00".
 * The countdown says how long; this says when, which a countdown can't.
 * @param {number|null} deadline Epoch ms, or null.
 * @param {string} [locale] BCP 47 locale; defaults to the browser's.
 * @returns {string} The label, or "No deadline".
 */
export function departureTime(deadline, locale = undefined) {
  if (deadline == null) return "No deadline";
  const d = new Date(deadline);
  const day = d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `Due ${day.replace(",", "")}, ${time}`;
}

// --- Collections: time since the last visit -----------------------------------

/** Past this, a collection is idle: worth a nudge, not a nag. */
export const IDLE_AFTER_MS = 30 * DAY;

/**
 * How long since a group was last opened, and every string a surface needs
 * for it. Collections have no deadline, so this is their clock instead.
 * @typedef {Object} Visit
 * @property {"never"|"recent"|"idle"} kind Status.
 * @property {string} short  Compact text: "Now", "45m", "2h", "12d", "New".
 * @property {string} flap   "Idle" past IDLE_AFTER_MS, else "": the clock says the rest.
 * @property {string} spoken A sentence for assistive tech and tooltips.
 */

/**
 * The visit status for a last-opened timestamp.
 * @param {number|null} lastOpenedAt Epoch ms of the last open, or null.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {Visit} The status and its strings.
 */
export function visitStatus(lastOpenedAt, now = Date.now()) {
  if (lastOpenedAt == null) {
    return { kind: "never", short: "New", flap: "", spoken: "Never opened" };
  }
  // Another machine's clock can stamp a visit slightly in the future; that is
  // "just now", not a negative age.
  const since = Math.max(0, now - lastOpenedAt);
  const mins = Math.floor(since / MINUTE);
  const hours = Math.floor(since / HOUR);
  const days = Math.floor(since / DAY);
  const short = mins < 1 ? "Now" : hours < 1 ? `${mins}m` : days < 1 ? `${hours}h` : `${days}d`;
  const idle = since >= IDLE_AFTER_MS;
  return {
    kind: idle ? "idle" : "recent",
    short,
    flap: idle ? "Idle" : "",
    spoken: mins < 1 ? "Visited just now" : `Last visited ${spanWords(since)} ago`,
  };
}

/**
 * Order two groups with deadlines on a list: soonest first, with
 * finished groups (every tab done) after every live one — finished work
 * should not sit above something still due.
 * @param {import("./models.js").TabGroup} a A group with a deadline.
 * @param {import("./models.js").TabGroup} b Another.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {number} A sort comparator result.
 */
export function compareDepartures(a, b, now = Date.now()) {
  const gone = (g) => (groupDeparture(g, now).kind === "departed" ? 1 : 0);
  return gone(a) - gone(b) || a.deadline - b.deadline;
}

// --- Painting ---------------------------------------------------------------

/**
 * Paint a departure onto an element from its deadline and done-ness, and
 * remember both on the element so refreshDepartures can repaint it without the
 * group. Skips the DOM write when nothing visible changed, so a once-a-second
 * ticker leaves alone what reads the same.
 * @param {HTMLElement} el The element to paint.
 * @param {{deadline: number|null, allDone: boolean}} source What to measure.
 * @param {"short"|"flap"|"clock"} as Which rendering.
 * @param {number} now Epoch ms to measure from.
 * @returns {void}
 */
function paint(el, source, as, now) {
  const dep = departureStatus(source, now);
  // The timer circle beside the clock: the share of the run-up still left.
  // Overdue and finished read full; no deadline reads empty.
  const span = source.deadline - source.start;
  const left = dep.kind === "delayed" || dep.kind === "departed" ? 100
    : dep.kind === "none" || !(span > 0) ? 0
    : Math.round(Math.min(1, Math.max(0, (source.deadline - now) / span)) * 100);
  el.style.setProperty("--dep-left", String(left));
  el.dataset.depStart = Number.isFinite(source.start) ? String(source.start) : "";
  const text = dep[as];
  el.classList.add("dep", `dep-${as}`);
  // An element that showed a visit (the group had no deadline) is a departure
  // now; left behind, the visit marks would have the ticker paint over it.
  delete el.dataset.visitAs;
  delete el.dataset.visitAt;
  el.dataset.depAs = as;
  el.dataset.depDeadline = source.deadline == null ? "" : String(source.deadline);
  el.dataset.depAllDone = source.allDone ? "1" : "0";
  el.title = dep.spoken;
  if (el.dataset.kind === dep.kind && el.dataset.depText === text) return;
  el.dataset.kind = dep.kind;
  el.dataset.depText = text;
  el.textContent = text;
  // "19h 17m" is cryptic read aloud; the sentence isn't.
  if (as === "clock") {
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", dep.spoken);
  }
}

/**
 * When a group's current run-up began: its last reset (a recurring group's
 * new cycle), else when it was made.
 * @param {import("./models.js").TabGroup} group The group.
 * @returns {number|null} Epoch ms, or null if unknown.
 */
function groupStart(group) {
  return group.lastResetAt ?? group.createdAt ?? null;
}

/**
 * Paint a group's departure onto an element.
 * @param {HTMLElement} el The element to paint.
 * @param {import("./models.js").TabGroup} group The group.
 * @param {"short"|"flap"|"clock"} as Which rendering.
 * @param {{now?: number}} [opts] `now` is the epoch ms to measure from.
 * @returns {void}
 */
export function paintDeparture(el, group, as, { now = Date.now() } = {}) {
  paint(el, { deadline: group.deadline ?? null, allDone: isAllDone(group), start: groupStart(group) }, as, now);
}

/**
 * Paint how long since a collection was last visited — the clock a group with
 * no deadline has instead of a departure. Remembers the timestamp on the
 * element so refreshDepartures keeps it ticking, and clears any departure
 * marks so the ticker never paints a departure over it.
 * @param {HTMLElement} el The element to paint.
 * @param {number|null} lastOpenedAt Epoch ms of the last visit, or null.
 * @param {"short"|"flap"|"clock"|"spoken"} as Which rendering; "spoken" is
 *   the plain sentence ("Last visited 2 hours ago"), for a label beside the clock.
 * @param {{now?: number}} [opts] As for paintDeparture.
 * @returns {void}
 */
export function paintVisit(el, lastOpenedAt, as, { now = Date.now() } = {}) {
  const visit = visitStatus(lastOpenedAt, now);
  const text = visit[as === "clock" ? "short" : as];
  // A label is plain text, so it takes no clock styling.
  if (as !== "spoken") el.classList.add("dep", `dep-${as}`);
  delete el.dataset.depAs;
  delete el.dataset.depDeadline;
  delete el.dataset.depAllDone;
  delete el.dataset.depStart;
  el.dataset.visitAs = as;
  el.dataset.visitAt = lastOpenedAt == null ? "" : String(lastOpenedAt);
  el.title = visit.spoken;
  if (as === "clock") {
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", visit.spoken);
  }
  if (el.dataset.kind === visit.kind && el.dataset.depText === text) return;
  el.dataset.kind = visit.kind;
  el.dataset.depText = text;
  el.textContent = text;
}

/**
 * Repaint every departure under a root from what was remembered on it. Run on
 * a timer, this is what turns Due soon into Overdue while a page sits open.
 * @param {ParentNode} [root] Where to look.
 * @param {number} [now] Epoch ms to measure from.
 * @returns {void}
 */
export function refreshDepartures(root = document, now = Date.now()) {
  root.querySelectorAll("[data-dep-as]").forEach((el) => {
    const d = el.dataset.depDeadline;
    const st = el.dataset.depStart;
    paint(el, { deadline: d === "" ? null : Number(d), allDone: el.dataset.depAllDone === "1",
      start: st ? Number(st) : null },
      el.dataset.depAs, now);
  });
  root.querySelectorAll("[data-visit-as]").forEach((el) => {
    const at = el.dataset.visitAt;
    paintVisit(el, at === "" ? null : Number(at), el.dataset.visitAs, { now });
  });
}
