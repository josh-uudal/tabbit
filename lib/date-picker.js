/**
 * @file The themed calendar behind every deadline field. The field itself stays
 * a native `datetime-local` input, so its value, its typing and its locale order
 * are the browser's own; this only replaces the pop-up the browser would open,
 * which can't be styled. Styles are `.dp-*` in config/tokens.css.
 * @module lib/date-picker
 */

import { toLocalDatetimeInput } from "./format.js";

/** Times offered as buttons; any other one is typed. */
const QUICK_TIMES = ["09:00", "17:00", "23:59"];
/** A day picked with no time yet is due at its end, so today is never already late. */
const DEFAULT_TIME = "23:59";
/** Gap (px) between the field and the calendar, and to the window's edges. */
const GAP = 4;

/**
 * The 42 days a month's page shows: whole weeks, so every month is the same
 * height and paging never moves the buttons under the pointer.
 * @param {number} year Full year.
 * @param {number} month Month, 0-11.
 * @param {number} firstDay First day of the week, 0 (Sunday) to 6.
 * @returns {Date[]} Local midnights.
 */
export function monthDays(year, month, firstDay) {
  const lead = (new Date(year, month, 1).getDay() - firstDay + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i));
}

/**
 * The same day `delta` months away, held to that month's last day (31 Jan
 * plus one month is 28 Feb, not 3 Mar).
 * @param {Date} date The starting day.
 * @param {number} delta Months to move.
 * @returns {Date} Local midnight.
 */
export function addMonths(date, delta) {
  const last = new Date(date.getFullYear(), date.getMonth() + delta + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + delta, Math.min(date.getDate(), last));
}

/**
 * The first day of the week where the user is.
 * @returns {number} 0 (Sunday) to 6.
 */
function localeFirstDay() {
  const locale = new Intl.Locale(navigator.language);
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7;
}

/**
 * Build an element.
 * @param {string} tag Tag name.
 * @param {string} className Class.
 * @param {string} [text] Text content.
 * @returns {HTMLElement}
 */
function make(tag, className, text = "") {
  const el = document.createElement(tag);
  el.className = className;
  if (tag === "button") el.type = "button";
  el.textContent = text;
  return el;
}

/**
 * Give a `datetime-local` input the themed calendar: a button inside the field,
 * and a popover with the month, the time, Clear and Done. Every pick is written
 * to the input at once and announced with an `input` event, as typing is.
 * @param {HTMLInputElement} input The field.
 * @returns {void}
 */
export function attachDatePicker(input) {
  const wrap = make("span", "dp");
  input.replaceWith(wrap);
  const button = make("button", "dp-btn");
  button.title = "Pick a date";
  button.setAttribute("aria-label", "Pick a date");
  button.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>`;
  wrap.append(input, button);

  // On the body, not in the field: the field sits in a <label>, which would
  // send clicks on the calendar's blank parts to the input.
  const pop = make("div", "dp-pop");
  pop.popover = "auto";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Pick a date and time");
  document.body.appendChild(pop);
  button.popoverTargetElement = pop;

  const arrow = (label, path, delta) => {
    const b = make("button", "dp-nav");
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    b.addEventListener("click", () => { day = addMonths(day, delta); draw(); });
    return b;
  };
  const head = make("div", "dp-head");
  const title = make("span", "dp-title");
  title.setAttribute("aria-live", "polite");
  head.append(arrow("Previous month", "M15 18l-6-6 6-6", -1), title, arrow("Next month", "M9 18l6-6-6-6", 1));

  const grid = make("div", "dp-grid");
  grid.setAttribute("role", "grid");

  const timeRow = make("div", "dp-time");
  const time = make("input", "dp-time-input mono");
  time.type = "time";
  time.setAttribute("aria-label", "Time");
  time.addEventListener("input", () => {
    const picked = pickedDay();
    if (time.value) set(picked ?? day, time.value);
    else if (picked) set(picked, DEFAULT_TIME);
  });
  // Leave partial edits alone until focus moves out of the native time field.
  time.addEventListener("blur", () => { time.value = input.value.slice(11, 16); });
  timeRow.append(time, ...QUICK_TIMES.map((t) => {
    const label = new Date(`2000-01-01T${t}`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const b = make("button", "dp-quick", label);
    b.dataset.time = t;
    b.addEventListener("click", () => set(pickedDay() ?? day, t));
    return b;
  }));

  const foot = make("div", "dp-foot");
  const clear = make("button", "dp-clear", "Clear");
  clear.addEventListener("click", () => { write(""); pop.hidePopover(); });
  const done = make("button", "dp-done", "Done");
  done.addEventListener("click", () => pop.hidePopover());
  foot.append(clear, done);
  pop.append(head, grid, timeRow, foot);

  const firstDay = localeFirstDay();
  /** The day the keyboard is on; its month is the one showing. */
  let day = new Date();

  const pickedDay = () => (input.value ? new Date(input.value) : null);
  const write = (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  /** Set the field to a day at a time ("HH:MM") and redraw. */
  function set(date, hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    write(toLocalDatetimeInput(new Date(day).setHours(h, m)));
    draw();
  }

  /** Redraw the month around `day`, optionally moving focus onto it. */
  function draw({ focus = false } = {}) {
    const picked = pickedDay()?.toDateString();
    const today = new Date(new Date().toDateString());
    const days = monthDays(day.getFullYear(), day.getMonth(), firstDay);
    title.textContent = day.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    grid.setAttribute("aria-label", title.textContent);

    const row = (cells) => {
      const r = make("div", "dp-row");
      r.setAttribute("role", "row");
      r.append(...cells);
      return r;
    };
    const names = days.slice(0, 7).map((d) => {
      const n = make("span", "dp-weekday", d.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2));
      n.setAttribute("role", "columnheader");
      n.setAttribute("aria-label", d.toLocaleDateString(undefined, { weekday: "long" }));
      return n;
    });
    const cells = days.map((d) => {
      const b = make("button", "dp-day mono", String(d.getDate()));
      b.setAttribute("role", "gridcell");
      b.setAttribute("aria-label", d.toLocaleDateString(undefined, { dateStyle: "full" }));
      b.setAttribute("aria-selected", String(d.toDateString() === picked));
      b.tabIndex = d.toDateString() === day.toDateString() ? 0 : -1;
      if (d.getTime() === today.getTime()) b.setAttribute("aria-current", "date");
      if (d < today || d.getMonth() !== day.getMonth()) b.classList.add("is-dim");
      b.addEventListener("click", () => {
        set(d, input.value.slice(11, 16) || DEFAULT_TIME);
        grid.querySelector('[tabindex="0"]').focus();
      });
      return b;
    });
    grid.replaceChildren(row(names), ...Array.from({ length: 6 }, (_, w) => row(cells.slice(w * 7, w * 7 + 7))));

    const hhmm = input.value.slice(11, 16);
    // Not while it's being typed in: setting it would throw the cursor back to the hours.
    if (document.activeElement !== time) time.value = hhmm;
    timeRow.querySelectorAll(".dp-quick").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.time === hhmm)));
    clear.disabled = !input.value;
    if (focus) grid.querySelector('[tabindex="0"]').focus();
  }

  grid.addEventListener("keydown", (e) => {
    const by = (n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
    const inWeek = (day.getDay() - firstDay + 7) % 7;
    const to = {
      ArrowLeft: () => by(-1), ArrowRight: () => by(1), ArrowUp: () => by(-7), ArrowDown: () => by(7),
      Home: () => by(-inWeek), End: () => by(6 - inWeek),
      PageUp: () => addMonths(day, e.shiftKey ? -12 : -1), PageDown: () => addMonths(day, e.shiftKey ? 12 : 1),
    }[e.key];
    if (!to) return;
    e.preventDefault();
    day = to();
    draw({ focus: true });
  });

  // The page's own shortcuts (Escape closes settings, Delete removes a tab)
  // must not fire for keys pressed in here.
  pop.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Escape") return;
    e.preventDefault(); // or the extension popup closes as well
    pop.hidePopover();
  });

  /** Under the field, or over it when there's no room; always inside the window. */
  const place = () => {
    const at = wrap.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = pop;
    const below = at.bottom + GAP;
    const above = at.top - GAP - h;
    const fitsBelow = below + h + GAP <= innerHeight;
    const top = fitsBelow ? below : above;
    // No room either way (the short popup): it has to lie over the field, so
    // keep to the right and leave the date, on the left, readable.
    const left = fitsBelow || above >= GAP ? at.left : at.right - w;
    pop.style.left = `${Math.max(GAP, Math.min(left, document.documentElement.clientWidth - w - GAP))}px`;
    pop.style.top = `${Math.max(GAP, Math.min(top, innerHeight - h - GAP))}px`;
  };
  pop.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    day = pickedDay() ?? new Date();
    draw();
  });
  pop.addEventListener("toggle", (e) => {
    if (e.newState !== "open") return;
    place();
    grid.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  });
  const follow = () => { if (pop.matches(":popover-open")) place(); };
  document.addEventListener("scroll", follow, { capture: true, passive: true });
  window.addEventListener("resize", follow);

  // The keys that open the browser's own calendar open this one.
  input.addEventListener("keydown", (e) => {
    if (e.key !== " " && e.key !== "F4" && !(e.altKey && e.key === "ArrowDown")) return;
    e.preventDefault();
    button.click();
  });
}
