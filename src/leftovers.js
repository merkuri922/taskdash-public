// Leftovers in the fridge (public/leftovers-help.html). Shared by the REST API and MCP.
// Adding one and clearing one each give a little XP. From OLD_DAYS old a leftover gets a low-energy
// "Throw out ..." task; ticking that task off and tapping Gone are the same thing (one reward, one undo).
import { localNow } from '../public/lib/dates.js';
import { parseLeftover, ageDays, ageText, isOld, mealCard, throwOutTitle, OLD_DAYS, LEFTOVER_XP, DINNER } from '../public/lib/leftovers.js';
import * as tasks from './tasks.js';
import * as critters from './critters.js';

const nowIso = () => new Date().toISOString();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function describe(r, today) {
  return { id: r.id, name: r.name, made_on: r.made_on, age_days: ageDays(r.made_on, today), age: ageText(r.made_on, today),
    old: isOld(r.made_on, today), status: r.status, gone_on: r.gone_on, task_id: r.task_id };
}

async function row(env, id) {
  const r = await env.DB.prepare('SELECT * FROM leftovers WHERE id = ?').bind(id).first();
  if (!r) throw new tasks.HttpError(404, `no leftover ${id}`);
  return r;
}

async function inFridge(env) {
  return (await env.DB.prepare("SELECT * FROM leftovers WHERE status = 'in' ORDER BY made_on, id").all()).results;
}

/** Leftovers in the fridge, oldest first. */
export async function list(env) {
  await ensureTasks(env);
  const today = localNow(env.TZ).date;
  return (await inFridge(env)).map(r => describe(r, today));
}

export async function get(env, id) {
  return describe(await row(env, id), localNow(env.TZ).date);
}

export const kvGet = async (env, key) => (await env.DB.prepare('SELECT value FROM kv WHERE key = ?').bind(key).first())?.value ?? null;
export const kvSet = (env, key, value) => env.DB.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();

// Changing the list in the evening answers "What did you have for dinner?" for tonight.
async function answerDinner(env) {
  const now = localNow(env.TZ);
  if (now.hour >= DINNER[0]) await kvSet(env, 'dinner_done', now.date);
}

/** The lunch or dinner card for Do next right now, or null. */
export async function meal(env) {
  const now = localNow(env.TZ);
  const [lunch, dinner] = await Promise.all([kvGet(env, 'lunch_done'), kvGet(env, 'dinner_done')]);
  return mealCard(await inFridge(env), now, { lunch, dinner });
}

/** The × on a meal card: hide it until the next lunch / dinner. Changes nothing else. */
export async function dismiss(env, kind) {
  if (!['lunch', 'dinner'].includes(kind)) throw new tasks.HttpError(400, 'kind must be lunch or dinner');
  await kvSet(env, `${kind}_done`, localNow(env.TZ).date);
  return { ok: true };
}

function clean(input, today) {
  const out = {};
  if ('name' in input) {
    out.name = String(input.name || '').trim();
    if (!out.name) throw new tasks.HttpError(400, 'name required');
  }
  if ('made_on' in input) {
    if (!DATE.test(String(input.made_on))) throw new tasks.HttpError(400, 'made_on must be YYYY-MM-DD');
    if (input.made_on > today) throw new tasks.HttpError(400, "made_on can't be in the future");
    out.made_on = input.made_on;
  }
  return out;
}

/** Add from quick-add `text` ("Hot dogs fri") and/or explicit name / made_on (explicit wins). */
export async function add(env, body) {
  const today = localNow(env.TZ).date;
  const parsed = typeof body.text === 'string' && body.text.trim() ? parseLeftover(body.text, today) : {};
  const l = clean({ made_on: today, ...parsed, ...Object.fromEntries(['name', 'made_on'].filter(k => body[k] != null).map(k => [k, body[k]])) }, today);
  if (!l.name) throw new tasks.HttpError(400, 'name required');
  const now = nowIso();
  const r = await env.DB.prepare('INSERT INTO leftovers (name, made_on, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING *')
    .bind(l.name, l.made_on, now, now).first();
  const reward = await critters.grant(env, { title: r.name, xp: LEFTOVER_XP, why: 'leftovers added', source: `leftover:${r.id}:add` });
  await answerDinner(env);
  await ensureTasks(env);
  return { leftover: await get(env, r.id), reward };
}

const openTask = async (env, taskId) => {
  if (!taskId) return null;
  const t = await env.DB.prepare('SELECT id, status FROM tasks WHERE id = ?').bind(taskId).first();
  return t && (t.status === 'active' || t.status === 'inbox') ? t : null;
};

/** Fix a name or date. No XP. */
export async function update(env, id, patch) {
  const r = await row(env, id);
  const l = clean(patch, localNow(env.TZ).date);
  const madeOn = l.made_on ?? r.made_on;
  await env.DB.prepare('UPDATE leftovers SET name = ?, made_on = ?, updated_at = ? WHERE id = ?')
    .bind(l.name ?? r.name, madeOn, nowIso(), r.id).run();
  // A later date can make it not old after all: its throw-out task goes away.
  if (r.task_id && !isOld(madeOn, localNow(env.TZ).date) && await openTask(env, r.task_id)) {
    await tasks.deleteTask(env, r.task_id);
    await env.DB.prepare('UPDATE leftovers SET task_id = NULL WHERE id = ?').bind(r.id).run();
  }
  await ensureTasks(env);
  return get(env, r.id);
}

/** Undo of adding: it was never there. Takes back the XP and its throw-out task. */
export async function remove(env, id) {
  const r = await row(env, id);
  await critters.ungrant(env, `leftover:${r.id}:add`);
  await critters.ungrant(env, `leftover:${r.id}:gone`);
  if (r.task_id) await tasks.deleteTask(env, r.task_id).catch(() => {});
  await env.DB.prepare('DELETE FROM leftovers WHERE id = ?').bind(r.id).run();
  return { ok: true, name: r.name };
}

/** Eaten or thrown out. With an open throw-out task, this ticks it off (and that gives the reward). */
export async function gone(env, id) {
  const r = await row(env, id);
  if (r.status !== 'in') throw new tasks.HttpError(409, `${r.name} is already gone`);
  const task = await openTask(env, r.task_id);
  if (task) {
    const res = await tasks.completeTask(env, task.id);
    return { leftover: await get(env, r.id), reward: res.reward, completionId: res.completionId };
  }
  await env.DB.prepare("UPDATE leftovers SET status = 'gone', gone_on = ?, updated_at = ? WHERE id = ?").bind(localNow(env.TZ).date, nowIso(), r.id).run();
  const reward = await critters.grant(env, { title: r.name, xp: LEFTOVER_XP, why: 'leftovers gone', source: `leftover:${r.id}:gone` });
  await answerDinner(env);
  return { leftover: await get(env, r.id), reward };
}

/** Undo of gone: back in the fridge, XP taken back (and its throw-out task reopened, if it had one). */
export async function restore(env, id) {
  const r = await row(env, id);
  if (r.status === 'in') return get(env, r.id);
  if (r.gone_completion) {
    await tasks.undoCompletion(env, r.gone_completion); // calls restoreByCompletion
  } else {
    await critters.ungrant(env, `leftover:${r.id}:gone`);
    await env.DB.prepare("UPDATE leftovers SET status = 'in', gone_on = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), r.id).run();
  }
  return get(env, r.id);
}

/**
 * Called by tasks.completeTask: if `task` is a leftover's throw-out task, the leftover is gone and the
 * completion gives the leftover reward instead of the task's own. Returns that reward, or null.
 */
export async function goneByTask(env, task, completionId, doneOn) {
  const r = await env.DB.prepare("SELECT * FROM leftovers WHERE task_id = ? AND status = 'in'").bind(task.id).first();
  if (!r) return null;
  await env.DB.prepare("UPDATE leftovers SET status = 'gone', gone_on = ?, gone_completion = ?, updated_at = ? WHERE id = ?")
    .bind(doneOn, completionId, nowIso(), r.id).run();
  await answerDinner(env);
  return critters.grant(env, { title: r.name, xp: LEFTOVER_XP, why: 'leftovers gone', completionId });
}

/** Called by tasks.undoCompletion: put back a leftover that completion cleared. */
export async function restoreByCompletion(env, completionId) {
  await env.DB.prepare("UPDATE leftovers SET status = 'in', gone_on = NULL, gone_completion = NULL, updated_at = ? WHERE gone_completion = ?")
    .bind(nowIso(), completionId).run();
}

/**
 * Leftovers OLD_DAYS or older get one "Throw out ..." task (low energy, 2 min). Its title follows the
 * age and name. A leftover whose task was deleted doesn't get a new one.
 */
export async function ensureTasks(env) {
  const today = localNow(env.TZ).date;
  for (const r of await inFridge(env)) {
    if (ageDays(r.made_on, today) < OLD_DAYS) continue;
    const title = throwOutTitle(r.name, r.made_on, today);
    if (!r.task_id) {
      const t = await tasks.createTask(env, {
        title, tags: ['low_energy'], minutes: 2,
        notes: 'Tick it off once it’s thrown out, or if it’s already gone: that also clears it from Leftovers. Snooze it if it’s still in the fridge.',
      });
      await env.DB.prepare('UPDATE leftovers SET task_id = ?, updated_at = ? WHERE id = ?').bind(t.id, nowIso(), r.id).run();
    } else {
      await env.DB.prepare("UPDATE tasks SET title = ? WHERE id = ? AND title <> ? AND status IN ('active', 'inbox')").bind(title, r.task_id, title).run();
    }
  }
}
