// Routines (README "Routines"; logic in public/lib/routines.js). Shared by the REST API and MCP.
import { HttpError } from './tasks.js';
import { localNow } from '../public/lib/dates.js';
import { withOwed } from '../public/lib/accrue.js';

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const fromRow = r => r && { ...r, rolls_into: r.rolls_into ?? null };

export async function listRoutines(env) {
  const { results } = await env.DB.prepare(`SELECT r.*, (SELECT COUNT(*) FROM tasks t WHERE t.routine_id = r.id
    AND t.status IN ('active', 'inbox')) AS item_count FROM routines r ORDER BY r.window_start, r.sort, r.id`).all();
  return results.map(fromRow);
}

export async function getRoutine(env, id) {
  const r = fromRow(await env.DB.prepare('SELECT * FROM routines WHERE id = ?').bind(id).first());
  if (!r) throw new HttpError(404, `no routine ${id}`);
  return r;
}

/** A routine with all its active items (due today or not), in order. */
export async function routineWithItems(env, id) {
  const r = await getRoutine(env, id);
  const { results } = await env.DB.prepare(`SELECT * FROM tasks WHERE routine_id = ? AND status IN ('active', 'inbox')
    ORDER BY routine_pos IS NULL, routine_pos, id`).bind(id).all();
  const day = localNow(env.TZ).date;
  return { ...r, items: results.map(t => withOwed({ ...t, tags: JSON.parse(t.tags || '[]'), blocked_by: JSON.parse(t.blocked_by || '[]') }, day)) };
}

function clean(input) {
  const r = {};
  for (const k of ['name', 'emoji', 'window_start', 'window_end', 'rolls_into', 'notes', 'sort']) if (k in input) r[k] = input[k] === '' ? null : input[k];
  if ('name' in r) r.name = String(r.name || '').trim();
  if ('emoji' in r) r.emoji = String(r.emoji || '').trim().slice(0, 8);
  if ('notes' in r) r.notes = r.notes || '';
  if ('sort' in r) r.sort = Number(r.sort) || 0;
  if ('rolls_into' in r && r.rolls_into != null) {
    r.rolls_into = Number(r.rolls_into);
    if (!Number.isInteger(r.rolls_into) || r.rolls_into < 1) throw new HttpError(400, 'rolls_into must be a routine id');
  }
  for (const k of ['window_start', 'window_end']) {
    if (k in r && (r[k] == null || !HM.test(r[k]))) throw new HttpError(400, `${k} must be HH:MM (24-hour local time)`);
  }
  return r;
}

async function check(env, r) {
  if (!r.name) throw new HttpError(400, 'name required');
  if (!(r.window_start < r.window_end)) throw new HttpError(400, 'window_end must be after window_start, the same day');
  if (r.rolls_into == null) return;
  if (r.id && r.rolls_into === r.id) throw new HttpError(400, "a routine can't roll into itself");
  const all = new Map((await listRoutines(env)).map(x => [x.id, x]));
  if (!all.has(r.rolls_into)) throw new HttpError(400, `rolls_into: no routine ${r.rolls_into}`);
  for (let x = all.get(r.rolls_into), n = 0; x && n < 50; x = all.get(x.rolls_into), n++) {
    if (x.id === r.id) throw new HttpError(400, 'rolls_into would make a loop');
  }
}

export async function createRoutine(env, body) {
  const r = { emoji: '', notes: '', sort: 0, rolls_into: null, ...clean(body) };
  await check(env, r);
  const now = new Date().toISOString();
  const row = await env.DB.prepare(`INSERT INTO routines (name, emoji, window_start, window_end, rolls_into, notes, sort, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(r.name, r.emoji, r.window_start, r.window_end, r.rolls_into, r.notes, r.sort, now, now).first();
  return getRoutine(env, row.id);
}

export async function updateRoutine(env, id, patch) {
  const r = { ...await getRoutine(env, id), ...clean(patch) };
  await check(env, r);
  await env.DB.prepare(`UPDATE routines SET name = ?, emoji = ?, window_start = ?, window_end = ?, rolls_into = ?, notes = ?, sort = ?,
    updated_at = ? WHERE id = ?`)
    .bind(r.name, r.emoji, r.window_start, r.window_end, r.rolls_into, r.notes, r.sort, new Date().toISOString(), r.id).run();
  return getRoutine(env, id);
}

/** Its items stay as ordinary tasks (no window, no reminder); routines that rolled into it stop rolling. */
export async function deleteRoutine(env, id) {
  const r = await getRoutine(env, id);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`UPDATE tasks SET routine_id = NULL, routine_pos = NULL, carry = NULL, check_at = NULL, show_early = 0, remind_at = NULL,
      updated_at = ? WHERE routine_id = ?`).bind(now, id),
    env.DB.prepare('UPDATE routines SET rolls_into = NULL WHERE rolls_into = ?').bind(id),
    env.DB.prepare('DELETE FROM routines WHERE id = ?').bind(id),
  ]);
  return r;
}

/** Set the order of a routine's items. `ids` must be items of this routine; any left out keep their place after them. */
export async function reorder(env, id, ids) {
  const r = await routineWithItems(env, id);
  const list = (Array.isArray(ids) ? ids : []).map(Number);
  const mine = new Set(r.items.map(t => t.id));
  const bad = list.filter(x => !mine.has(x));
  if (bad.length) throw new HttpError(400, `not in this routine: ${bad.join(', ')}`);
  const order = [...new Set(list), ...r.items.map(t => t.id).filter(x => !list.includes(x))];
  await env.DB.batch(order.map((tid, i) => env.DB.prepare('UPDATE tasks SET routine_pos = ? WHERE id = ?').bind(i + 1, tid)));
  return routineWithItems(env, id);
}

/** Next free position at the end of a routine. */
export async function nextPos(env, id) {
  const r = await env.DB.prepare('SELECT MAX(routine_pos) AS m FROM tasks WHERE routine_id = ?').bind(id).first();
  return (r?.m || 0) + 1;
}
