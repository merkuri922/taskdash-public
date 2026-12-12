// Critter rewards: how much XP ticking off a task is worth, and how XP turns into levels.
// Everything is worked out from fields the task already has, so adding a task never needs a reward.
// Runs in the Worker (awarding) and the browser (showing progress).
import { daysBetween } from './dates.js';
import { isWindowTask } from './schedule.js';

export const CAP = 50;          // most XP one task can give; always less than the smallest level
export const MAX_LEVEL = 20;    // reaching it = grown up, heads out into the world, a new egg arrives
// Overall speed. Higher = slower. ~300 XP/week puts a whole critter at about 3 months.
export const PACE = 1;
// XP to go from level n-1 to n. The egg hatches at level 1.
export const levelSize = n => Math.round((80 + 12 * (n - 1)) * PACE);
// Growth stages by level. Names are internal; the page never shows them.
export const STAGES = [[0, 'egg'], [1, 'baby'], [5, 'child'], [10, 'teen'], [15, 'adult']];

export const TOTAL = Array.from({ length: MAX_LEVEL }, (_, i) => levelSize(i + 1)).reduce((a, b) => a + b, 0);

export const stageOf = level => STAGES.filter(([l]) => level >= l).pop()[1];

/** Total XP needed to reach `level` (0 for the egg). */
export const xpToLevel = level => Array.from({ length: level }, (_, i) => levelSize(i + 1)).reduce((a, b) => a + b, 0);

/** The stages a critter at `level` has already reached, oldest first: [{ stage, level }]. Never later ones. */
export const stagesReached = level => STAGES.filter(([l]) => level >= l).map(([l, stage]) => ({ stage, level: l }));

/** { level, into, need, stage, grown }: `into` XP of the `need` needed for the next level. */
export function progress(xp) {
  let level = 0, left = Math.max(0, xp);
  while (level < MAX_LEVEL && left >= levelSize(level + 1)) left -= levelSize(++level);
  const grown = level >= MAX_LEVEL;
  return { level, into: grown ? 0 : left, need: grown ? 0 : levelSize(level + 1), stage: stageOf(level), grown };
}

/** A phone call: tagged #call, or the title starts with Call/Phone (or mentions a phone call). */
export const isCall = t => (t.tags || []).includes('call') || /^\s*(call|phone|ring)\b/i.test(t.title || '') || /\bphone call\b/i.test(t.title || '');

/** Daily-ish things done reliably: routines with a window, daily repeats, and weekday-set repeats. */
const isEveryday = t => t.repeat === 'fixed' && (isWindowTask(t) || !!t.on_days || (t.every_unit === 'day' && (t.every_n || 1) <= 2));

const weeks = d => (d < 14 ? `${d} days` : `${Math.round(d / 7)} weeks`);

/**
 * XP for completing task `t` (its state *before* completing) on local date `doneOn`.
 * Returns { xp, why } where `why` is a short human reason ("phone call · put off 3 weeks").
 */
export function rewardFor(t, doneOn) {
  const why = [];
  // A routine checklist item: a little each, since a routine has several and runs most days.
  if (t.routine_id) return { xp: isCall(t) ? 4 : 2, why: isCall(t) ? 'phone call' : 'routine' };
  if (isEveryday(t)) {
    const xp = Math.min(CAP, 4 + Math.min(4, Math.floor((t.minutes || 0) / 10)));
    return { xp: isCall(t) ? xp * 2 : xp, why: isCall(t) ? 'phone call' : 'routine' };
  }
  let xp = t.repeat === 'fixed' ? 8 : 10;

  if (t.minutes) {
    const m = Math.min(15, Math.floor(t.minutes / 5));
    if (m >= 3) why.push(t.minutes >= 60 ? `${Math.round(t.minutes / 6) / 10}h job` : `${t.minutes} min job`);
    xp += m;
  }

  // Put off: the clearest signal wins, worth up to 20.
  let late = 0, lateWhy = '';
  const consider = (pts, w) => { if (pts > late) { late = pts; lateWhy = w; } };
  if (t.repeat === 'flex' && t.last_done) {
    const over = daysBetween(t.last_done, doneOn) - (t.max_days || 2 * (t.ideal_days || 7));
    if (over > 0) consider(over, `${weeks(over)} overdue`);
  }
  if (t.repeat !== 'flex' && t.due_on && t.due_on < doneOn) {
    const over = daysBetween(t.due_on, doneOn);
    consider(over, `${weeks(over)} overdue`);
  }
  if (t.deadline && t.deadline < doneOn) {
    const over = daysBetween(t.deadline, doneOn);
    consider(2 * over, `${weeks(over)} past the deadline`);
  }
  if (t.repeat === 'none' && t.created_at) {
    // Waiting around: nothing for the first week, then 1 point per 3 days.
    const from = [t.created_at.slice(0, 10), t.show_from].filter(Boolean).sort().pop();
    const waited = daysBetween(from, doneOn);
    if (waited > 7) consider(Math.floor((waited - 7) / 3), `put off ${weeks(waited)}`);
  }
  late = Math.min(20, late);
  if (late >= 2) why.push(lateWhy);
  xp += late;

  if (t.importance > 0) { xp += 5 * t.importance; why.push(t.importance > 1 ? 'most important' : 'important'); }
  if (isCall(t)) { xp *= 2; why.unshift('phone call'); }
  if (xp >= CAP) why.push('max reward');
  return { xp: Math.max(1, Math.min(CAP, xp)), why: why.join(' · ') };
}
