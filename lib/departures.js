/**
 * @file Departure-board status for a group: delayed (overdue), boarding (due
 * within a day), on time, departed (every tab done) or no deadline at all —
 * plus the strings each surface shows for it. One source, so the popup, the
 * rail, the board and the header can never disagree about how late something
 * is. The pure half is below; the DOM half (painting and re-ticking) follows.
 * @module lib/departures
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Inside this window a group is boarding rather than on time. */
export const BOARDING_WINDOW_MS = DAY;

/**
 * Flap labels, sentence case. CSS uppercases them on screen; screen readers
 * get the word, not a run of capitals spelled out letter by letter.
 * @readonly
 * @type {Object<string, string>}
 */
export const FLAP_LABELS = {
  delayed: "Delayed",
  boarding: "Boarding",
  ontime: "On time",
  departed: "Departed",
  none: "No deadline",
};

/**
 * A group's departure status and every string a surface needs for it.
 * @typedef {Object} Departure
 * @property {"delayed"|"boarding"|"ontime"|"departed"|"none"} kind Status.
 * @property {string} flap   Status label, sentence case.
 * @property {string} clock  Board text for tiles: "17:58", "3D 23H", "+1D 02H".
 * @property {string} short  Compact text for lists: "17:58", "3d", "+1d".
 * @property {string} spoken A sentence for assistive tech and tooltips.
 */

/**
 * Zero-pad to two digits.
 * @param {number} n A non-negative integer.
 * @returns {string} The padded number.
 */
function pad(n) {
  return String(n).padStart(2, "0");
}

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
 * Board and compact text for a span of a day or more. Past ten days the hours
 * stop mattering, and dropping them keeps a far-off clock from outgrowing its
 * column.
 * @param {number} ms A duration of at least one day.
 * @returns {{clock: string, short: string}} e.g. {clock: "3D 23H", short: "3d"}.
 */
function dayClock(ms) {
  const days = Math.floor(ms / DAY);
  const hours = Math.floor(ms / HOUR) % 24;
  return { clock: days >= 10 ? `${days}D` : `${days}D ${pad(hours)}H`, short: `${days}d` };
}

/**
 * Assemble a Departure.
 * @param {Departure["kind"]} kind The status.
 * @param {string} clock Board text.
 * @param {string} short Compact text.
 * @param {string} spoken Sentence for assistive tech.
 * @returns {Departure} The departure.
 */
function make(kind, clock, short, spoken) {
  return { kind, flap: FLAP_LABELS[kind], clock, short, spoken };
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
  if (!Number.isFinite(deadline)) return make("none", "--:--", "—", "No deadline");
  // Finished work has left, however late it left — calling it delayed would
  // nag about something there is nothing left to do for.
  if (allDone) return make("departed", "DONE", "done", "Every tab is done");

  const remaining = deadline - now;
  if (remaining <= 0) {
    const over = -remaining;
    const spoken = `Overdue by ${spanWords(over)}`;
    if (over >= DAY) {
      const { clock, short } = dayClock(over);
      return make("delayed", `+${clock}`, `+${short}`, spoken);
    }
    const mins = Math.floor(over / MINUTE);
    const hours = Math.floor(mins / 60);
    return make("delayed", `+${pad(hours)}:${pad(mins % 60)}`, hours >= 1 ? `+${hours}h` : `+${mins}m`, spoken);
  }

  const spoken = `Departs in ${spanWords(remaining)}`;
  if (remaining < BOARDING_WINDOW_MS) {
    const mins = Math.floor(remaining / MINUTE);
    const clock = `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
    return make("boarding", clock, clock, spoken);
  }
  const { clock, short } = dayClock(remaining);
  return make("ontime", clock, short, spoken);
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
 * The exact moment a group departs, as a label: "Departs Sat 3 Oct, 08:00".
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
  return `Departs ${day.replace(",", "")}, ${time}`;
}

// --- Collections: time since the last visit -----------------------------------

/** Past this, a collection is idle: worth a nudge, not a nag. */
export const IDLE_AFTER_MS = 30 * DAY;

/**
 * How long since a group was last opened, and every string a surface needs
 * for it. Collections have no deadline, so this is their clock instead.
 * @typedef {Object} Visit
 * @property {"never"|"recent"|"idle"} kind Status.
 * @property {string} short  Compact text: "now", "45m", "2h", "12d", "new".
 * @property {string} clock  Board text: the compact text uppercased.
 * @property {string} status "Idle" past IDLE_AFTER_MS, else "".
 * @property {string} flap   Board status: "New" (never opened), "Standby", "Idle".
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
    return { kind: "never", short: "new", clock: "NEW", status: "", flap: "New", spoken: "Never opened" };
  }
  // Another machine's clock can stamp a visit slightly in the future; that is
  // "just now", not a negative age.
  const since = Math.max(0, now - lastOpenedAt);
  const mins = Math.floor(since / MINUTE);
  const hours = Math.floor(since / HOUR);
  const days = Math.floor(since / DAY);
  const short = mins < 1 ? "now" : hours < 1 ? `${mins}m` : days < 1 ? `${hours}h` : `${days}d`;
  const idle = since >= IDLE_AFTER_MS;
  return {
    kind: idle ? "idle" : "recent",
    short,
    clock: short.toUpperCase(),
    status: idle ? "Idle" : "",
    flap: idle ? "Idle" : "Standby",
    spoken: mins < 1 ? "Visited just now" : `Last visited ${spanWords(since)} ago`,
  };
}

/**
 * Order two groups with deadlines on a departures list: soonest first, with
 * departed groups (every tab done) after every live one — finished work
 * should not sit above something still boarding.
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
 * Fill an element with split-flap tiles for a clock string: one tile per
 * character, a narrow separator for ":", a gap for " ".
 * @param {HTMLElement} el The container.
 * @param {string} clock Board text, e.g. "17:58".
 * @returns {void}
 */
function fillTiles(el, clock) {
  el.replaceChildren(...[...clock].map((ch) => {
    const span = document.createElement("span");
    if (ch === ":") { span.className = "dep-sep"; span.textContent = ":"; }
    else if (ch === " ") span.className = "dep-gap";
    else { span.className = "dep-tile"; span.textContent = ch; }
    return span;
  }));
}

/** One flap frame; a tile settles after 5 + 3·index frames, so they land left to right. */
const FLIP_FRAME_MS = 55;
const DIGITS = "0123456789";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Whether the person has asked for less motion.
 * @returns {boolean} True when prefers-reduced-motion is set.
 */
function prefersLessMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The characters a cell spins through before landing. Digits spin through
 * digits and letters through letters, so "3D" never shows a "Q" in the
 * number's place; separators and signs don't spin at all.
 * @param {string} ch The character the cell lands on.
 * @returns {string} The spin pool, or "" for a character that doesn't spin.
 */
function spinPool(ch) {
  if (DIGITS.includes(ch)) return DIGITS;
  if (LETTERS.includes(ch)) return LETTERS;
  return "";
}

/**
 * Spin an element's characters through their pools and land them on the real
 * ones, left to right — the board flipping into place. Only the visible text
 * moves: depText and the spoken label already hold the real value.
 * @param {HTMLElement} el The painted element.
 * @param {string} text The text it lands on.
 * @param {"short"|"tiles"} as Which rendering is being spun.
 * @returns {void}
 */
function spinIn(el, text, as) {
  const tiles = as === "tiles" ? [...el.querySelectorAll(".dep-tile")] : null;
  const finals = tiles ? tiles.map((t) => t.textContent) : [...text];
  const settleAt = finals.map((_, i) => 5 + 3 * i);
  const last = Math.max(...settleAt);
  const shown = [...finals];
  let frame = 0;
  el.dataset.flipping = "1";
  el.dataset.flipped = "1";
  el._depSpin = setInterval(() => {
    frame++;
    finals.forEach((ch, i) => {
      if (frame > settleAt[i]) return;
      const pool = spinPool(ch);
      shown[i] = frame === settleAt[i] || !pool ? ch : pool[Math.floor(Math.random() * pool.length)];
      if (tiles) {
        tiles[i].textContent = shown[i];
        // Restart the flap's fold so every frame reads as a new card dropping.
        tiles[i].classList.remove("is-flip");
        void tiles[i].offsetWidth;
        tiles[i].classList.add("is-flip");
      }
    });
    if (!tiles) el.textContent = shown.join("");
    if (frame >= last) stopSpin(el);
  }, FLIP_FRAME_MS);
}

/**
 * End a spin in progress, if there is one.
 * @param {HTMLElement} el The painted element.
 * @returns {void}
 */
function stopSpin(el) {
  clearInterval(el._depSpin);
  delete el._depSpin;
  delete el.dataset.flipping;
}

/**
 * Paint a departure onto an element from its deadline and done-ness, and
 * remember both on the element so refreshDepartures can repaint it without the
 * group. Skips the DOM write when nothing visible changed, so a once-a-second
 * ticker does not rebuild tiles that read the same.
 * @param {HTMLElement} el The element to paint.
 * @param {{deadline: number|null, allDone: boolean}} source What to measure.
 * @param {"short"|"flap"|"tiles"} as Which rendering.
 * @param {number} now Epoch ms to measure from.
 * @param {boolean} flip Spin the characters into place (clocks only).
 * @returns {void}
 */
function paint(el, source, as, now, flip) {
  const dep = departureStatus(source, now);
  // The timer circle beside the clock: the share of the run-up still left.
  // Overdue and finished read full; no deadline reads empty.
  const span = source.deadline - source.start;
  const left = dep.kind === "delayed" || dep.kind === "departed" ? 100
    : dep.kind === "none" || !(span > 0) ? 0
    : Math.round(Math.min(1, Math.max(0, (source.deadline - now) / span)) * 100);
  el.style.setProperty("--dep-left", String(left));
  el.dataset.depStart = Number.isFinite(source.start) ? String(source.start) : "";
  const text = as === "flap" ? dep.flap : as === "tiles" ? dep.clock : dep.short;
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
  // New text supersedes a spin still landing on the old one.
  if (el._depSpin) stopSpin(el);
  el.dataset.kind = dep.kind;
  el.dataset.depText = text;
  if (as === "tiles") {
    fillTiles(el, text);
    // A row of single letters is noise to a screen reader; the sentence isn't.
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", dep.spoken);
  } else {
    el.textContent = text;
  }
  if (flip && as !== "flap" && !prefersLessMotion()) spinIn(el, text, as);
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
 * @param {"short"|"flap"|"tiles"} as Which rendering.
 * @param {{flip?: boolean, now?: number}} [opts] `flip` spins a clock's
 *   characters into place — for a page's first load, not for every repaint;
 *   `now` is the epoch ms to measure from.
 * @returns {void}
 */
export function paintDeparture(el, group, as, { flip = false, now = Date.now() } = {}) {
  paint(el, { deadline: group.deadline ?? null, allDone: isAllDone(group), start: groupStart(group) }, as, now, flip);
}

/**
 * Paint how long since a collection was last visited — the clock a group with
 * no deadline has instead of a departure. Remembers the timestamp on the
 * element so refreshDepartures keeps it ticking, and clears any departure
 * marks so the ticker never paints a departure over it.
 * @param {HTMLElement} el The element to paint.
 * @param {number|null} lastOpenedAt Epoch ms of the last visit, or null.
 * @param {"short"|"flap"|"tiles"|"spoken"} as Which rendering; "spoken" is
 *   the plain sentence ("Last visited 2 hours ago"), for a label beside tiles.
 * @param {{flip?: boolean, now?: number}} [opts] As for paintDeparture.
 * @returns {void}
 */
export function paintVisit(el, lastOpenedAt, as, { flip = false, now = Date.now() } = {}) {
  const visit = visitStatus(lastOpenedAt, now);
  const text = as === "flap" ? visit.flap : as === "tiles" ? visit.clock
    : as === "spoken" ? visit.spoken : visit.short;
  // A label is plain text, not a board element, so it takes no board styling.
  if (as !== "spoken") el.classList.add("dep", `dep-${as}`);
  delete el.dataset.depAs;
  delete el.dataset.depDeadline;
  delete el.dataset.depAllDone;
  delete el.dataset.depStart;
  el.dataset.visitAs = as;
  el.dataset.visitAt = lastOpenedAt == null ? "" : String(lastOpenedAt);
  el.title = visit.spoken;
  if (as === "tiles") {
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", visit.spoken);
  }
  if (el.dataset.kind === visit.kind && el.dataset.depText === text) return;
  if (el._depSpin) stopSpin(el);
  el.dataset.kind = visit.kind;
  el.dataset.depText = text;
  if (as === "tiles") fillTiles(el, text);
  else el.textContent = text;
  if (flip && as !== "flap" && !prefersLessMotion()) spinIn(el, text, as);
}

/**
 * Repaint every departure under a root from what was remembered on it. Run on
 * a timer, this is what flips Boarding to Delayed while a page sits open.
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
      el.dataset.depAs, now, false);
  });
  root.querySelectorAll("[data-visit-as]").forEach((el) => {
    const at = el.dataset.visitAt;
    paintVisit(el, at === "" ? null : Number(at), el.dataset.visitAs, { now });
  });
}
