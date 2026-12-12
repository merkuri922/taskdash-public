// Turns a task's repeat settings into the uniform timing fields the ranker uses:
//   show_from  - date it starts appearing (null = now)
//   due_on     - date it becomes pressing (flex: max interval; fixed: the occurrence)
//   deadline   - real-consequence date (set by hand, never computed)
// Fixed repeats can also have:
//   on_days    - weekday set ('01234' = Sun–Thu); occurrences fall only on those days
//   window_start / window_end - 'HH:MM'; the occurrence can only be done in that window. It's hidden
//                before it opens (except in "Later today") and lapses quietly once it closes.
// One-off tasks and flex chores can have a window too ("doable hours", e.g. vacuum 9 AM–8 PM): it only
// shows during those hours each day, but never lapses; outside them it waits for the next day.
import { addDays, addInterval, daysBetween, weekdayOf } from './dates.js';

export const hasWindow = t => !!(t.window_start && t.window_end);
/** Use-it-or-lose-it window task: a fixed repeat with a window. Other tasks with a window just have doable hours. */
export const isWindowTask = t => t.repeat === 'fixed' && hasWindow(t);

// First date >= d that is an allowed occurrence day.
function onOrAfter(t, d) {
  if (!t.on_days) return d;
  for (let i = 0; i < 7; i++) if (t.on_days.includes(String(weekdayOf(addDays(d, i))))) return addDays(d, i);
  return d;
}

/** The occurrence after `d`. */
export function nextOccurrence(t, d) {
  if (t.on_days) return onOrAfter(t, addDays(d, 1));
  return addInterval(d, t.every_n || 1, t.every_unit || 'day');
}

/** Local 'YYYY-MM-DDTHH:MM' open and close times of the window for the occurrence on `d`. */
export function windowOf(t, d) {
  const endDay = t.window_end <= t.window_start ? addDays(d, 1) : d;
  return { start: `${d}T${t.window_start}`, end: `${endDay}T${t.window_end}` };
}

/** 'before' | 'open' | 'closed' for the task's current occurrence at local time `nowStr`. */
export function windowState(t, nowStr) {
  const w = windowOf(t, t.due_on);
  return nowStr < w.start ? 'before' : nowStr < w.end ? 'open' : 'closed';
}

/**
 * Doable hours of a non-routine task at local time `nowStr`:
 * { state: 'open', end } | { state: 'before', start } (opens later today) | { state: 'after', start } (next opening).
 */
export function hoursState(t, nowStr) {
  const today = nowStr.slice(0, 10);
  const prev = windowOf(t, addDays(today, -1)); // a past-midnight window from yesterday may still be open
  if (nowStr < prev.end) return { state: 'open', end: prev.end };
  const w = windowOf(t, today);
  if (nowStr < w.start) return { state: 'before', start: w.start };
  if (nowStr < w.end) return { state: 'open', end: w.end };
  return { state: 'after', start: windowOf(t, addDays(today, 1)).start };
}

function placeWindow(t) {
  t.show_from = t.due_on;
  t.remind_at = `${t.due_on}T${t.window_start}`;
  return t;
}

export function applySchedule(t) {
  if (t.repeat === 'flex') {
    const ideal = t.ideal_days || 7;
    const max = t.max_days || ideal * 2;
    t.ideal_days = ideal;
    t.max_days = max;
    t.show_from = t.last_done ? addDays(t.last_done, ideal) : null;
    t.due_on = t.last_done ? addDays(t.last_done, max) : null;
  }
  if (t.repeat === 'fixed') {
    if (t.on_days) { t.every_n = 1; t.every_unit = 'week'; }
    if (t.due_on) t.due_on = onOrAfter(t, t.due_on);
    if (hasWindow(t) && t.due_on) placeWindow(t);
  }
  return t;
}

/**
 * Move a window task past any occurrences whose window has closed (nobody needs to tick those off).
 * Returns true if anything changed. `nowStr` is local 'YYYY-MM-DDTHH:MM'.
 */
export function rollWindow(t, nowStr) {
  if (t.repeat !== 'fixed' || !hasWindow(t) || !t.due_on) return false;
  const before = t.due_on;
  let guard = 0;
  while (windowState(t, nowStr) === 'closed' && guard++ < 400) t.due_on = nextOccurrence(t, t.due_on);
  if (t.due_on === before) return false;
  if (t.snooze_until && t.snooze_until <= t.due_on) t.snooze_until = null;
  placeWindow(t);
  return true;
}

// Mutates and returns the task as it should be after being done on `today`.
export function completeTask(t, today) {
  t.snooze_until = null;
  if (t.repeat === 'flex') {
    t.last_done = today;
    return applySchedule(t);
  }
  if (t.repeat === 'fixed' && hasWindow(t) && t.due_on) {
    // Done for the current occurrence (even early, before the window opens).
    let next = nextOccurrence(t, t.due_on);
    while (next < today) next = nextOccurrence(t, next);
    t.due_on = next;
    t.last_done = today;
    return placeWindow(t);
  }
  if (t.repeat === 'fixed' && t.due_on && t.every_n && t.every_unit) {
    const lead = t.show_from ? daysBetween(t.show_from, t.due_on) : 0;
    let next = nextOccurrence(t, t.due_on);
    while (next <= today) next = nextOccurrence(t, next);
    if (t.remind_at) t.remind_at = next + t.remind_at.slice(10);
    if (t.deadline) t.deadline = addDays(t.deadline, daysBetween(t.due_on, next));
    t.due_on = next;
    t.show_from = lead > 0 ? addDays(next, -lead) : next;
    t.last_done = today;
    return t;
  }
  t.status = 'done';
  t.last_done = today;
  return t;
}
