// Task operations shared by the REST API (web app, Shortcuts) and the MCP connector (Claude).
import { localNow } from '../public/lib/dates.js';
import { applySchedule, completeTask as completeSchedule, rollWindow } from '../public/lib/schedule.js';
import { rank } from '../public/lib/rank.js';
import { CARRY, normMonths, placeCheck, placeItem, rollItem } from '../public/lib/routines.js';
import * as routines from './routines.js';
import { parseQuickAdd } from '../public/lib/parse.js';
import { money, owedOn, withOwed } from '../public/lib/accrue.js';
import { addMinutes, nowLocal } from './push.js';
import * as critters from './critters.js';
import * as leftovers from './leftovers.js';

export const FIELDS = ['title', 'notes', 'status', 'tags', 'importance', 'minutes', 'repeat', 'every_n', 'every_unit',
  'on_days', 'window_start', 'window_end', 'ideal_days', 'max_days', 'last_done', 'show_from', 'due_on', 'deadline', 'remind_at', 'snooze_until', 'done_at', 'blocked_by',
  'routine_id', 'routine_pos', 'carry', 'check_at', 'show_early', 'months', 'accrue', 'paid_part'];
export const STATUSES = ['inbox', 'active', 'done', 'archived'];

// Snoozes are a date (back that morning) or a local time ("snooze 1 hour").
const SNOOZE_RE = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?$/;
const SNOOZE_MSG = k => `${k} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM (local time)`;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const fromRow = r => r && { ...r, tags: JSON.parse(r.tags || '[]'), blocked_by: JSON.parse(r.blocked_by || '[]') };
export const today = env => localNow(env.TZ).date;

// Validate/normalize an incoming partial task. Unknown keys are ignored.
export function clean(input) {
  const t = {};
  for (const k of FIELDS) if (k in input) t[k] = input[k] === '' ? null : input[k];
  if ('tags' in t) t.tags = Array.isArray(t.tags) ? [...new Set(t.tags.map(String))] : [];
  for (const k of ['importance', 'minutes', 'every_n', 'ideal_days', 'max_days', 'routine_id', 'routine_pos']) {
    if (t[k] != null) t[k] = Number(t[k]) || null;
  }
  if (t.importance == null && 'importance' in t) t.importance = 0;
  if (t.importance != null && ![-1, 0, 1, 2].includes(t.importance)) {
    throw new HttpError(400, 'importance must be 2 (most important), 1 (important), 0 (normal) or -1 (want/fun)');
  }
  if ('title' in t) t.title = String(t.title || '').trim();
  if ('notes' in t) t.notes = t.notes || '';
  if ('status' in t && !STATUSES.includes(t.status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
  if ('repeat' in t && !['none', 'fixed', 'flex'].includes(t.repeat)) throw new HttpError(400, 'repeat must be none, fixed or flex');
  if ('every_unit' in t && t.every_unit != null && !['day', 'week', 'month', 'year'].includes(t.every_unit)) {
    throw new HttpError(400, 'every_unit must be day, week, month or year');
  }
  for (const k of ['last_done', 'show_from', 'due_on', 'deadline']) {
    if (t[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(t[k])) throw new HttpError(400, `${k} must be YYYY-MM-DD`);
  }
  if (t.snooze_until != null && !SNOOZE_RE.test(t.snooze_until)) throw new HttpError(400, SNOOZE_MSG('snooze_until'));
  if (t.remind_at != null && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t.remind_at)) {
    throw new HttpError(400, 'remind_at must be YYYY-MM-DDTHH:MM (local time)');
  }
  for (const k of ['window_start', 'window_end']) {
    if (t[k] != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t[k])) throw new HttpError(400, `${k} must be HH:MM (24-hour local time)`);
  }
  if ('blocked_by' in t) {
    // Some MCP clients send arrays as a string ("[20]" or "20, 21").
    const b = t.blocked_by;
    const ids = b == null ? [] : Array.isArray(b) ? b : typeof b === 'string' ? (b.match(/-?\d+(\.\d+)?|[^\s,[\]\d]+/g) || []) : [b];
    if (ids.some(x => !Number.isInteger(Number(x)) || Number(x) < 1)) throw new HttpError(400, 'blocked_by must be a list of task ids');
    t.blocked_by = [...new Set(ids.map(Number))];
  }
  if (t.carry != null && !CARRY.includes(t.carry)) throw new HttpError(400, `carry must be one of ${CARRY.join(', ')}`);
  if (t.check_at != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.check_at)) throw new HttpError(400, 'check_at must be HH:MM (24-hour local time)');
  if ('show_early' in t) t.show_early = [true, 1, '1', 'true', 'on'].includes(t.show_early) ? 1 : 0;
  if ('months' in t) t.months = normMonths(t.months);
  for (const k of ['accrue', 'paid_part']) {
    if (t[k] == null) continue;
    t[k] = Number(t[k]);
    if (!Number.isFinite(t[k]) || t[k] < 0) throw new HttpError(400, `${k} must be an amount of 0 or more`);
    t[k] = Math.round(t[k] * 100) / 100 || null;
  }
  if (t.on_days != null) {
    const days = [...new Set(String(t.on_days).replace(/[^0-6]/g, ''))].sort().join('');
    if (!days) throw new HttpError(400, 'on_days must be weekday digits 0-6 (Sun=0), e.g. "01234"');
    t.on_days = days;
  }
  return t;
}

// Checks that need the whole task, after a create/update is merged.
function checkWhole(t) {
  if (!!t.window_start !== !!t.window_end) throw new HttpError(400, 'window_start and window_end go together');
  if (t.window_start && t.window_start === t.window_end) throw new HttpError(400, 'window_start and window_end must differ');
  if (t.on_days && t.repeat !== 'fixed') throw new HttpError(400, 'on_days needs repeat "fixed"');
  if (t.accrue && t.repeat !== 'fixed') throw new HttpError(400, 'accrue needs repeat "fixed"');
}

// A routine item's routine must exist; a new item goes to the end of its routine. Leaving a routine clears its settings.
async function checkRoutine(env, t, prev = {}) {
  if (!t.routine_id) {
    if (prev.routine_id) { t.routine_pos = null; t.carry = null; t.check_at = null; t.show_early = 0; t.remind_at = null; t.done_in = null; }
    return;
  }
  await routines.getRoutine(env, t.routine_id).catch(() => { throw new HttpError(400, `routine_id: no routine ${t.routine_id}`); });
  if (t.routine_pos == null || t.routine_id !== prev.routine_id) t.routine_pos = await routines.nextPos(env, t.routine_id);
}

// Blockers must exist, can't be the task itself, and can't (through their own blockers) wait on it.
async function checkBlockers(env, t) {
  if (!t.blocked_by?.length) return;
  if (t.id && t.blocked_by.includes(t.id)) throw new HttpError(400, "a task can't wait for itself");
  const { results } = await env.DB.prepare('SELECT id, blocked_by FROM tasks').all();
  const deps = new Map(results.map(r => [r.id, JSON.parse(r.blocked_by || '[]')]));
  const missing = t.blocked_by.filter(b => !deps.has(b));
  if (missing.length) throw new HttpError(400, `blocked_by: no task ${missing.join(', ')}`);
  if (!t.id) return;
  const seen = new Set(), stack = [...t.blocked_by];
  while (stack.length) {
    const b = stack.pop();
    if (b === t.id) throw new HttpError(400, 'blocked_by would make a loop (that task already waits on this one)');
    if (seen.has(b)) continue;
    seen.add(b);
    stack.push(...(deps.get(b) || []));
  }
}

/** Remove a finished task from everything waiting on it; returns the ids that were waiting. */
async function unblock(env, id) {
  const { results } = await env.DB.prepare('SELECT id, blocked_by FROM tasks WHERE blocked_by IS NOT NULL').all();
  const ids = [];
  for (const r of results) {
    const list = JSON.parse(r.blocked_by || '[]');
    if (!list.includes(id)) continue;
    const rest = list.filter(x => x !== id);
    await env.DB.prepare('UPDATE tasks SET blocked_by = ?, updated_at = ? WHERE id = ?')
      .bind(rest.length ? JSON.stringify(rest) : null, new Date().toISOString(), r.id).run();
    ids.push(r.id);
  }
  return ids;
}

export async function getTask(env, id) {
  const t = fromRow(await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first());
  if (!t) throw new HttpError(404, `no task ${id}`);
  return t;
}

// Internal columns: written by the server, never taken from a request (clean() only passes FIELDS).
const INTERNAL = ['done_in'];

async function save(env, t) {
  const cols = [...FIELDS, ...INTERNAL].filter(k => k in t);
  const vals = cols.map(k => (k === 'tags' ? JSON.stringify(t.tags)
    : k === 'blocked_by' ? (t.blocked_by?.length ? JSON.stringify(t.blocked_by) : null) : t[k] ?? null));
  const now = new Date().toISOString();
  if (t.id) {
    await env.DB.prepare(`UPDATE tasks SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .bind(...vals, now, t.id).run();
    return getTask(env, t.id);
  }
  const r = await env.DB.prepare(
    `INSERT INTO tasks (${cols.join(', ')}, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?) RETURNING id`,
  ).bind(...vals, now, now).first();
  return getTask(env, r.id);
}

/**
 * Window tasks whose window has closed move on to their next occurrence, done or not: nobody has to
 * tick off a missed one. Runs from the cron every minute and before the dashboard is ranked.
 */
export async function rollWindows(env, at = new Date()) {
  const now = nowLocal(env.TZ, at);
  const { results } = await env.DB.prepare(`SELECT * FROM tasks WHERE status IN ('active', 'inbox') AND repeat = 'fixed'
    AND window_start IS NOT NULL AND window_end IS NOT NULL AND due_on IS NOT NULL`).all();
  const moved = [];
  for (const row of results) {
    const t = fromRow(row);
    const from = t.due_on;
    if (!rollWindow(t, now)) continue;
    await env.DB.prepare('UPDATE tasks SET due_on = ?, show_from = ?, remind_at = ?, snooze_until = ?, updated_at = ? WHERE id = ?')
      .bind(t.due_on, t.show_from, t.remind_at, t.snooze_until ?? null, new Date().toISOString(), t.id).run();
    moved.push({ id: t.id, from, to: t.due_on });
  }
  return [...moved, ...await rollRoutineItems(env, now)];
}

/**
 * Routine items: lapsed occurrences move on (like window tasks), and check_at reminders are re-armed
 * (a kept item that was missed reminds again each day). Runs with rollWindows.
 */
async function rollRoutineItems(env, now) {
  const list = await routines.listRoutines(env);
  if (!list.length) return [];
  const byId = new Map(list.map(r => [r.id, r]));
  const { results } = await env.DB.prepare(`SELECT * FROM tasks WHERE status IN ('active', 'inbox') AND routine_id IS NOT NULL`).all();
  const moved = [];
  for (const row of results) {
    const t = fromRow(row);
    const from = t.due_on, remind = t.remind_at;
    const rolled = rollItem(t, byId, now);
    placeCheck(t, now.slice(0, 10));
    if (!rolled && t.remind_at === remind) continue;
    await env.DB.prepare('UPDATE tasks SET due_on = ?, show_from = ?, remind_at = ?, snooze_until = ?, updated_at = ? WHERE id = ?')
      .bind(t.due_on, t.show_from, t.remind_at, t.snooze_until ?? null, new Date().toISOString(), t.id).run();
    if (rolled) moved.push({ id: t.id, from, to: t.due_on, routine: t.routine_id });
  }
  return moved;
}

export async function dashboard(env) {
  await rollWindows(env);
  await leftovers.ensureTasks(env);
  const { results } = await env.DB.prepare("SELECT * FROM tasks WHERE status IN ('active', 'inbox')").all();
  const day = today(env);
  return rank(results.map(r => withOwed(fromRow(r), day)), localNow(env.TZ), { top: 1000, routines: await routines.listRoutines(env) });
}

/** Number for the app-icon badge (see rank.js). */
export const pressingCount = async env => (await dashboard(env)).pressing;

export async function listTasks(env, { status = 'active', query, tag } = {}) {
  const q = status === 'all'
    ? env.DB.prepare('SELECT * FROM tasks ORDER BY updated_at DESC')
    : env.DB.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC').bind(status);
  let tasks = (await q.all()).results.map(fromRow);
  if (query) {
    const needle = query.toLowerCase();
    tasks = tasks.filter(t => t.title.toLowerCase().includes(needle) || t.notes.toLowerCase().includes(needle));
  }
  if (tag) tasks = tasks.filter(t => t.tags.includes(tag));
  return tasks;
}

// `text` (quick-add syntax) is parsed first; explicit fields override what it parsed.
export async function createTask(env, body, defaultStatus = 'active') {
  let input = body;
  if (typeof body.text === 'string' && body.text.trim()) {
    const { text, ...rest } = body;
    input = { ...parseQuickAdd(text, today(env), env.SETTINGS), ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
  }
  const t = clean({ status: defaultStatus, tags: [], ...input });
  if (!t.title) throw new HttpError(400, 'title required');
  checkWhole(t);
  await checkBlockers(env, t);
  if (t.repeat === 'fixed' && !t.due_on) t.due_on = today(env);
  if (t.repeat === 'fixed' && !t.show_from) t.show_from = t.due_on;
  await checkRoutine(env, t);
  return save(env, placeCheck(applySchedule(t), today(env)));
}

export async function updateTask(env, id, patch) {
  const task = await getTask(env, id);
  const t = { ...task, ...clean(patch), id: task.id };
  checkWhole(t);
  if ('blocked_by' in patch) await checkBlockers(env, t);
  if (t.repeat === 'fixed' && t.due_on && !t.show_from) t.show_from = t.due_on;
  if (patch.status === 'active' && task.status === 'done') t.done_at = null;
  await checkRoutine(env, t, task);
  return save(env, placeCheck(applySchedule(t), today(env)));
}

export async function completeTask(env, id, { date, note } = {}) {
  await rollWindows(env); // tick off the current occurrence, not one that already lapsed
  const task = await getTask(env, id);
  if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  const doneOn = date || today(env);
  const t = placeCheck(completeSchedule({ ...task }, doneOn), today(env));
  if (t.status === 'done') t.done_at = new Date().toISOString();
  if (task.accrue) t.paid_part = null; // gave everything owed
  if (task.routine_id) t.done_in = doneOn === today(env) ? await tickedIn(env, task) : null;
  const saved = await save(env, t);
  // Anything waiting on this task can go ahead now (even if it repeats). Undo puts them back.
  const unblocked = await unblock(env, task.id);
  const c = await env.DB.prepare(
    'INSERT INTO completions (task_id, done_on, done_at, note, prev_state) VALUES (?, ?, ?, ?, ?) RETURNING id',
  ).bind(task.id, doneOn, new Date().toISOString(), note || '', JSON.stringify({ ...task, unblocked })).first();
  // A leftover's throw-out task gives the leftover reward instead (it's the same as tapping Gone).
  const reward = await leftovers.goneByTask(env, task, c.id, doneOn) || await critters.award(env, task, doneOn, c.id);
  return { task: saved, completionId: c.id, reward };
}

/**
 * "Gave part…" on a task whose amount adds up (public/lib/accrue.js): records `amount` toward what's owed
 * today. Giving all of it (or more) is the same as ticking it off. Returns { task, given, owed, full,
 * prev } with prev = the fields to PATCH back to undo a part payment (a full one undoes like any completion).
 */
export async function givePart(env, id, amount) {
  const task = await getTask(env, id);
  const a = Math.round(Number(amount) * 100) / 100;
  if (!task.accrue) throw new HttpError(400, `#${task.id} doesn't add up (no accrue amount)`);
  if (!(a > 0)) throw new HttpError(400, 'amount must be more than 0');
  const day = today(env);
  const owed = owedOn(task, day);
  if (!owed) throw new HttpError(400, 'nothing is owed right now');
  if (a >= owed) return { ...await completeTask(env, id, { note: `gave ${money(a)}` }), given: a, owed: 0, full: true };
  const prev = { paid_part: task.paid_part ?? null, last_done: task.last_done ?? null };
  const saved = await save(env, { ...task, paid_part: Math.round(((task.paid_part || 0) + a) * 100) / 100, last_done: day });
  return { task: saved, given: a, owed: owedOn(saved, day), full: false, prev };
}

// The routine whose checklist a routine item is ticked in right now: a later one when it has rolled there
// (e.g. After dinner's teeth ticked in Kid bedtime), so it stays ticked in place there. Null = its own.
async function tickedIn(env, task) {
  const byId = new Map((await routines.listRoutines(env)).map(r => [r.id, r]));
  const p = placeItem(task, byId, nowLocal(env.TZ));
  return p.routine && p.routine.id !== task.routine_id ? p.routine.id : null;
}

// The day a moment belongs to for this task. A window that runs past midnight (9 PM–1 AM) keeps its
// after-midnight part on the evening it started, so a scan at 12:30 AM counts for the night before.
export function tapDay(task, local) {
  if (task.window_start && task.window_end && task.window_end <= task.window_start) {
    const hhmm = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
    if (hhmm < task.window_end) {
      const d = new Date(local.date + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().slice(0, 10);
    }
  }
  return local.date;
}

export function rewardLine(r) {
  const c = r.critter;
  if (r.graduated) return `${r.graduated.name} has grown up and headed out into the world. A new egg arrived!`;
  if (r.hatched) return 'Your egg hatched! Open TaskDash to meet them.';
  if (r.evolved) return `${c.name} grew! Open TaskDash to see.`;
  if (c.level === 0) return `Your egg is getting warmer: ${c.need - c.into} XP until it hatches.`;
  if (r.levelUp) return `${c.name} reached level ${c.level}!`;
  return `${c.name} is level ${c.level} (${c.need - c.into} XP to level ${c.level + 1}).`;
}

/**
 * Complete from an NFC tag scan (iPhone Shortcut). A tag can be scanned by accident or twice, so this
 * completes at most once per day per task; a repeat scan just says it's done. `message` is ready to
 * show as the Shortcut's notification and never describes what the critter will grow into.
 */
export async function tapTask(env, id) {
  const task = await getTask(env, id);
  if (task.status === 'done') return { done: false, message: `${task.title}: already done ✓` };
  if (task.status !== 'active') return { done: false, message: `${task.title} isn't on your list (it's ${task.status}).` };
  const now = localNow(env.TZ);
  const day = tapDay(task, now);
  const { results } = await env.DB.prepare('SELECT done_at FROM completions WHERE task_id = ? ORDER BY id DESC LIMIT 5').bind(task.id).all();
  if (results.some(c => tapDay(task, localNow(env.TZ, new Date(c.done_at))) === day)) {
    return { done: false, message: `${task.title}: already done today ✓` };
  }
  const res = await completeTask(env, id);
  return { done: true, ...res, message: `${task.title} ✓ +${res.reward.xp} XP. ${rewardLine(res.reward)}` };
}

export async function undoCompletion(env, completionId) {
  const c = await env.DB.prepare('SELECT * FROM completions WHERE id = ?').bind(completionId).first();
  if (!c) throw new HttpError(404, `no completion ${completionId}`);
  await env.DB.prepare('DELETE FROM completions WHERE id = ?').bind(c.id).run();
  await critters.unaward(env, c.id);
  await leftovers.restoreByCompletion(env, c.id);
  const { unblocked = [], ...prev } = JSON.parse(c.prev_state);
  for (const id of unblocked) {
    const r = await env.DB.prepare('SELECT blocked_by FROM tasks WHERE id = ?').bind(id).first();
    if (!r) continue;
    const list = JSON.parse(r.blocked_by || '[]');
    if (!list.includes(prev.id)) await env.DB.prepare('UPDATE tasks SET blocked_by = ? WHERE id = ?').bind(JSON.stringify([...list, prev.id]), id).run();
  }
  return save(env, prev);
}

/** Untick a routine item ticked off today by mistake (undoes today's latest completion). */
export async function undoToday(env, id) {
  const c = await env.DB.prepare('SELECT id FROM completions WHERE task_id = ? AND done_on = ? ORDER BY id DESC LIMIT 1')
    .bind(id, today(env)).first();
  if (!c) throw new HttpError(404, 'not ticked off today');
  return undoCompletion(env, c.id);
}

export async function snoozeTask(env, id, until) {
  if (until != null && !SNOOZE_RE.test(until)) throw new HttpError(400, SNOOZE_MSG('until'));
  const task = await getTask(env, id);
  return save(env, { ...task, snooze_until: until || null });
}

// "Remind me again later" from a notification: move remind_at to N minutes from now.
export async function remindLater(env, id, minutes = 60) {
  const n = Math.min(Math.max(Number(minutes) || 60, 5), 7 * 24 * 60);
  const task = await getTask(env, id);
  return save(env, { ...task, remind_at: addMinutes(nowLocal(env.TZ), n) });
}

export async function deleteTask(env, id) {
  const task = await getTask(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM completions WHERE task_id = ?').bind(task.id),
    env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(task.id),
  ]);
  return task;
}

export async function listCompletions(env, { taskId, since, limit = 50 } = {}) {
  const where = [], args = [];
  if (taskId) { where.push('c.task_id = ?'); args.push(taskId); }
  if (since) { where.push('c.done_on >= ?'); args.push(since); }
  const sql = `SELECT c.id, c.task_id, t.title, c.done_on, c.note FROM completions c
    LEFT JOIN tasks t ON t.id = c.task_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY c.done_on DESC, c.id DESC LIMIT ?`;
  return (await env.DB.prepare(sql).bind(...args, Math.min(Number(limit) || 50, 500)).all()).results;
}

export { parseQuickAdd };
