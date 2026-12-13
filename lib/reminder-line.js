/**
 * @file The reminder line: a track from now to the deadline with a dot where
 * each reminder fires. Drawn on the group page's schedule card and in the
 * popup's new group form, where changing the mode moves the dots.
 * Styles live in config/tokens.css (.rline).
 * @module lib/reminder-line
 */

/**
 * Where each time sits along the line, as a percentage from `from` to `to`.
 * @param {number} from Epoch ms at the left end.
 * @param {number} to Epoch ms at the right end.
 * @param {number[]} times Epoch ms of each reminder.
 * @returns {number[]} Percentages 0-100, one decimal, clamped to the line.
 */
export function linePositions(from, to, times) {
  const span = to - from;
  if (span <= 0) return times.map(() => 100);
  return times.map((t) => Math.round(Math.min(100, Math.max(0, ((t - from) / span) * 100)) * 10) / 10);
}

/**
 * A short label for a time: weekday and clock within a week, else day and month.
 * @param {number} ms Epoch ms.
 * @param {number} now Epoch ms treated as now.
 * @returns {string} e.g. "Fri 17:00" or "3 Jan".
 */
export function shortWhen(ms, now) {
  const d = new Date(ms);
  if (ms - now < 6 * 86400000) {
    const day = d.toLocaleDateString(undefined, { weekday: "short" });
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return `${day} ${time}`;
  }
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * Draw or redraw the reminder line inside `host`. Redrawing reuses the dots
 * that are already there, so a mode change slides them rather than redraws.
 * @param {HTMLElement} host Element to draw into.
 * @param {{now: number, deadline: number|null, times: number[]}} opts What to show.
 * @returns {void}
 */
export function paintReminderLine(host, { now, deadline, times }) {
  let line = host.querySelector(".rline");
  if (!line) {
    line = document.createElement("div");
    line.className = "rline";
    line.setAttribute("role", "img");
    line.innerHTML =
      `<div class="rline-track"></div>` +
      `<div class="rline-ends"><span class="rline-from">Now</span><span class="rline-to"></span></div>`;
    host.appendChild(line);
  }
  const track = line.querySelector(".rline-track");
  const to = line.querySelector(".rline-to");
  const has = deadline != null && deadline > now;

  line.classList.toggle("is-empty", !has);
  to.textContent = has ? `Due ${shortWhen(deadline, now)}` : "No deadline";

  const shown = has ? times : [];
  const at = has ? linePositions(now, deadline, shown) : [];
  const dots = [...track.querySelectorAll(".rline-dot")];
  dots.slice(shown.length).forEach((d) => d.remove());
  shown.forEach((t, i) => {
    let dot = dots[i];
    if (!dot) {
      dot = document.createElement("span");
      dot.className = "rline-dot";
      track.appendChild(dot);
    }
    dot.style.setProperty("--at", `${at[i]}%`);
    dot.title = `Reminder ${i + 1}: ${shortWhen(t, now)}`;
  });

  line.setAttribute("aria-label", !has
    ? "No deadline, so no reminders"
    : shown.length === 0
      ? `No reminders before the deadline, ${shortWhen(deadline, now)}`
      : `${shown.length} reminder${shown.length === 1 ? "" : "s"} before the deadline, ${shortWhen(deadline, now)}: ` +
        shown.map((t) => shortWhen(t, now)).join(", "));
}
