/**
 * @file Reminder scheduling: the time-curve math plus helpers to create and
 * clear the underlying `chrome.alarms`.
 * 
 * Core formula:
 *  reminderTime[i] = now timeLeft * (i / (N + 1)) ^ p
 * where p (the mode exponent) controls WHEN reminders cluster:
 *  quick p=2 (early) | consistency p=1 (even) | procrastinator p=0.5 (late)
 * @module lib/reminders

*/

import { MODES } from "../config/constants.js";

/** @type {string} Prefix shared by every reminder alarm name. */
const ALARM_PREFIX = "reminder-";

/**
 * Build the alarm name for reminder #i of a group.
 * @param {string} groupId The group id.
 * @param {number} i The 1-based reminder index.
 * @returns {string} The alarm name, e.g. "reminder-abc123-2".
 */

export function alarmName(groupId, i) {
    return `${ALARM_PREFIX}${groupId}-${i}`;
}

/**
 * Parse the group id and index back out of an alarm name.
 * @param {string} name The alarm name to parse.
 * @returns {{groupId: string, index: number}|null} The parsed parts, or null if the name is not one of ours.
 */
export function parseAlarmName(name) {
  if (!name.startsWith(ALARM_PREFIX)) return null;
  const rest = name.slice(ALARM_PREFIX.length);
  const dash = rest.lastIndexOf("-");
  return { groupId: rest.slice(0, dash), index: Number(rest.slice(dash + 1)) };
}
 
/**
 * Compute the absolute times (epoch ms) at which reminders should fire.
 * Times already in the past are dropped.
 * @param {number} deadline Epoch ms of the deadline.
 * @param {number} count Number of reminders to fire.
 * @param {string} modeKey One of {@link module:config/constants.MODES}.
 * @param {number} [now] Epoch ms treated as "now" (injectable for testing).
 * @returns {number[]} The future reminder times, in ascending order.
 */
export function computeReminderTimes(deadline, count, modeKey, now = Date.now()) {
  const mode = MODES[modeKey] ?? MODES.consistency;
  const timeLeft = deadline - now;
  if (timeLeft <= 0 || count <= 0) return [];
 
  const times = [];
  for (let i = 1; i <= count; i++) {
    const fraction = Math.pow(i / (count + 1), mode.exponent);
    const t = now + timeLeft * fraction;
    if (t > now) times.push(Math.round(t));
  }
  return times;
}
 
/**
 * Schedule all reminders for a group, clearing any existing ones first. Does
 * nothing if the group has no deadline.
 * @param {import("./models.js").TabGroup} group The group to schedule for.
 * @returns {Promise<number[]>} The times (epoch ms) that were scheduled.
 */
export async function scheduleReminders(group) {
  await clearReminders(group.id);
  if (!group.deadline) return [];
 
  const times = computeReminderTimes(
    group.deadline,
    group.reminderCount,
    group.reminderMode
  );
 
  times.forEach((when, idx) => {
    chrome.alarms.create(alarmName(group.id, idx + 1), { when });
  });
  return times;
}
 
/**
 * Remove every alarm belonging to a group.
 * @param {string} groupId The group id.
 * @returns {Promise<void>}
 */
export async function clearReminders(groupId) {
  const all = await chrome.alarms.getAll();
  await Promise.all(
    all
      .filter((a) => {
        const parsed = parseAlarmName(a.name);
        return parsed && parsed.groupId === groupId;
      })
      .map((a) => chrome.alarms.clear(a.name))
  );
}