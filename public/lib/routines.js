// Routines: checklists of tasks shown together during a time window (README "Routines").
// A routine is just a name and a window ('HH:MM'–'HH:MM', same day). Its items are ordinary tasks with
// routine_id set; their own schedules decide which days they're on, so a routine "runs" on a day only if
// something in it is due. Items never show on their own while their routine is on, and a routine never
// notifies when it opens: only items with check_at push, and only if they're still open then.
//
// What happens to an item still open when its window ends (`carry`):
//   lapse - quietly skipped (fixed repeats move to the next occurrence; no biggie)
//   roll  - moves into the routine's `rolls_into` routine (shown at the top), lapses when that one ends
//   keep  - follows the whole rolls_into chain, then stays a normal task on Do next until it's done
// Only fixed repeats can lapse; a flex chore or one-off in a routine always keeps.
// `show_early` (opt-in, e.g. "Brush teeth" in My bedtime): on its due day the item also shows on its own as
// a normal task until its routine opens, then moves into the checklist if it's still not done.
// Runs in the browser and the Worker.
import { nextOccurrence } from './schedule.js';

export const CARRY = ['lapse', 'roll', 'keep'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Months stored as '1,2,3,10,11,12'. Anything else (bad or empty) means all year. */
export const monthList = s => (s ? String(s).split(',').map(Number).filter(m => m >= 1 && m <= 12) : []);
export const normMonths = s => {
  const m = [...new Set(monthList(Array.isArray(s) ? s.join(',') : s))].sort((a, b) => a - b);
  return m.length && m.length < 12 ? m.join(',') : null;
};
/** Seasonal tasks (months set) are hidden everywhere outside those months. */
export const inSeason = (t, date) => { const m = monthList(t.months); return !m.length || m.includes(+date.slice(5, 7)); };

/** Can this item lapse (skip an occurrence)? Only fixed repeats; everything else keeps. */
export const lapses = t => t.repeat === 'fixed' && (t.carry || 'lapse') !== 'keep';

/** The date the item's current occurrence is due (it's in its routine from that day). */
export function dueDay(t, today) {
  if (t.repeat === 'fixed') return t.due_on || today;
  return t.show_from || today; // flex: its ideal day; one-off: hide-until
}

/** Routines the item passes through on a day, in order: its own, then where it rolls. */
export function chainOf(t, byId) {
  const home = byId.get(t.routine_id);
  if (!home) return [];
  const chain = [home];
  const carry = lapses(t) ? t.carry || 'lapse' : 'keep';
  if (carry === 'lapse') return chain;
  for (let r = byId.get(home.rolls_into); r && !chain.includes(r); r = byId.get(r.rolls_into)) {
    chain.push(r);
    if (carry === 'roll') break;
  }
  return chain;
}

/**
 * Where a due item belongs at local time `nowStr`:
 *   { state: 'open' | 'before', routine } - in that routine's checklist (open now / later today)
 *   { state: 'early', routine } - a show_early item before its routine opens: shown on its own until then
 *   { state: 'normal' } - not in a routine right now: a kept item that's overdue, shown as a normal task
 *   { state: 'gone' }   - its occurrence has lapsed (the cron moves it on)
 */
export function placeItem(t, byId, nowStr) {
  const today = nowStr.slice(0, 10), hm = nowStr.slice(11, 16);
  const chain = chainOf(t, byId);
  if (!chain.length) return { state: 'normal' };
  const overdue = dueDay(t, today) < today;
  if (overdue && lapses(t)) return { state: 'gone' };
  if (overdue && hm < chain[0].window_start) return { state: 'normal' }; // missed earlier: on Do next until tonight
  if (t.show_early && !overdue && hm < chain[0].window_start) return { state: 'early', routine: chain[0] };
  for (const r of chain) {
    if (hm < r.window_start) return { state: 'before', routine: r };
    if (hm < r.window_end) return { state: 'open', routine: r };
  }
  return lapses(t) ? { state: 'gone' } : { state: 'normal' };
}

/** Local 'YYYY-MM-DDTHH:MM' when the item's occurrence due on `day` lapses, or null if it never does. */
export function lapseAt(t, byId, day) {
  if (!lapses(t)) return null;
  const chain = chainOf(t, byId);
  return chain.length ? `${day}T${chain[chain.length - 1].window_end}` : null;
}

/**
 * Move a lapsing item past occurrences that have lapsed (fixed repeats only). Returns true if it moved.
 * Like window tasks: a missed one isn't overdue, it's just gone.
 */
export function rollItem(t, byId, nowStr) {
  if (!lapses(t) || !t.due_on || !byId.has(t.routine_id)) return false;
  const before = t.due_on;
  let guard = 0;
  while (lapseAt(t, byId, t.due_on) <= nowStr && guard++ < 400) t.due_on = nextOccurrence(t, t.due_on);
  if (t.due_on === before) return false;
  t.show_from = t.due_on;
  if (t.snooze_until && t.snooze_until <= t.due_on) t.snooze_until = null;
  return true;
}

/**
 * Routine items keep no window of their own and remind only through check_at: on the day they're due,
 * or (a kept item that was missed) again each day until done. Call after any schedule change.
 */
export function placeCheck(t, today) {
  if (!t.routine_id) return t;
  t.window_start = t.window_end = null;
  if (!t.check_at) { t.remind_at = null; return t; }
  let d = dueDay(t, today);
  if (d < today) d = today;
  t.remind_at = `${d}T${t.check_at}`;
  return t;
}

/**
 * Build today's routine checklists. `items` are due routine items with their placement (from rank),
 * `ticked` are items already done today. Returns one group per routine that has anything today.
 */
export function buildGroups(routines, placed, ticked, nowStr) {
  const today = nowStr.slice(0, 10);
  const groups = new Map();
  const groupOf = r => {
    if (!groups.has(r.id)) {
      groups.set(r.id, {
        id: `routine-${r.id}`, group: 'routine', routine: r, routine_id: r.id, title: r.name, emoji: r.emoji || '',
        tags: [], importance: 0, items: [], done: [],
        opens: `${today}T${r.window_start}`, closes: `${today}T${r.window_end}`,
      });
    }
    return groups.get(r.id);
  };
  const pos = t => t.routine_pos ?? 1e9;
  const nameOf = id => routines.find(r => r.id === id)?.name || '';
  for (const { t, routine } of placed) {
    const g = groupOf(routine);
    g.items.push(routine.id === t.routine_id ? t : { ...t, from_routine: nameOf(t.routine_id) });
  }
  // A ticked item stays in the checklist it was ticked in (done_in: a routine it had rolled into), else its own.
  for (const t of ticked) {
    const at = routines.find(r => r.id === t.done_in);
    if (at) groupOf(at).done.push({ ...t, from_routine: nameOf(t.routine_id) });
    else groupOf(routines.find(r => r.id === t.routine_id)).done.push(t);
  }
  const hm = nowStr.slice(11, 16);
  for (const g of groups.values()) {
    // Items rolled in from an earlier routine come first, in their own routine's order.
    g.items.sort((a, b) => (!!b.from_routine - !!a.from_routine) || pos(a) - pos(b) || a.title.localeCompare(b.title));
    g.done.sort((a, b) => pos(a) - pos(b));
    g.state = hm < g.routine.window_start ? 'before' : hm < g.routine.window_end ? 'open' : 'after';
    g.left = g.items.length;
    g.total = g.items.length + g.done.length;
  }
  return [...groups.values()].sort((a, b) => a.opens.localeCompare(b.opens) || a.routine.sort - b.routine.sort);
}
