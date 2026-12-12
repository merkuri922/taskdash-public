// Christmas countdown (public/lib/countdown.js has the rules). State lives in the kv table:
// christmas_countdown = 'on' | 'off' (missing = on); christmas_sign_task = id of the bedtime sign item.
// The item is an ordinary daily task in My bedtime; the cron keeps its title in step with the date,
// archives it when the countdown is off (or Christmas has come) and brings it back when it's turned on.
import { localNow } from '../public/lib/dates.js';
import { daysUntilChristmas, signTitle, signWanted } from '../public/lib/countdown.js';
import { kvGet, kvSet } from './leftovers.js';
import * as tasks from './tasks.js';
import * as routines from './routines.js';

const ON = 'christmas_countdown', TASK = 'christmas_sign_task';
const NOTES = 'Christmas countdown: the number changes by itself each day. To stop it, use Turn off on the 🎄 line at the bottom of the home screen.';

export async function state(env, at = new Date()) {
  const [on, task] = await Promise.all([kvGet(env, ON), kvGet(env, TASK)]);
  const days = daysUntilChristmas(localNow(env.TZ, at).date);
  return { on: on !== 'off', days, task_id: Number(task) || null };
}

export async function set(env, on) {
  if (typeof on !== 'boolean') throw new tasks.HttpError(400, 'on must be true or false');
  await kvSet(env, ON, on ? 'on' : 'off');
  await sync(env);
  return state(env);
}

/** Cron (and after a switch): put the sign item where it should be. Returns what changed, or null. */
export async function sync(env, at = new Date()) {
  const s = await state(env, at);
  const today = localNow(env.TZ, at).date;
  if (s.on && s.days <= 0) { await kvSet(env, ON, 'off'); s.on = false; } // Christmas: done for the year
  const t = s.task_id && await env.DB.prepare('SELECT id, status, title FROM tasks WHERE id = ?').bind(s.task_id).first();
  if (!signWanted(s.on, s.days)) {
    if (t && (t.status === 'active' || t.status === 'inbox')) { await tasks.updateTask(env, t.id, { status: 'archived' }); return { archived: t.id }; }
    return null;
  }
  const title = signTitle(s.days);
  if (!t) {
    const bedtime = (await routines.listRoutines(env)).find(r => /^my bedtime$/i.test(r.name.trim()));
    const made = await tasks.createTask(env, {
      title, notes: NOTES, repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: today, routine_id: bedtime?.id ?? null,
    });
    await kvSet(env, TASK, String(made.id));
    return { created: made.id, title };
  }
  if (t.status !== 'active') {
    await tasks.updateTask(env, t.id, { status: 'active', title, due_on: today, show_from: today });
    return { restored: t.id, title };
  }
  if (t.title !== title) {
    await env.DB.prepare('UPDATE tasks SET title = ?, updated_at = ? WHERE id = ?').bind(title, new Date().toISOString(), t.id).run();
    return { retitled: t.id, title };
  }
  return null;
}
