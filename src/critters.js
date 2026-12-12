// The critter the owner raises by doing tasks. Each completion adds XP (public/lib/xp.js); at MAX_LEVEL the
// critter grows up and heads out into the world, and a new egg arrives. Nothing ever goes down on its
// own: no decay, no streaks. Only an undo takes XP back.
import { localNow } from '../public/lib/dates.js';
import { rewardFor, progress, TOTAL, stagesReached, xpToLevel } from '../public/lib/xp.js';
import { SPECIES } from '../public/critters/art.js';

const NAMES = ['Pip', 'Bramble', 'Mochi', 'Juniper', 'Tuck', 'Sprocket', 'Clover', 'Nib', 'Pickle', 'Wren', 'Biscuit',
  'Fennel', 'Pebble', 'Quill', 'Marlo', 'Dot', 'Toffee', 'Basil', 'Puddle', 'Fig', 'Nettle', 'Sorrel', 'Bun', 'Ziggy'];
export const RARE_CHANCE = 1 / 12;

const nowIso = () => new Date().toISOString();
const pick = list => list[Math.floor(Math.random() * list.length)];

async function xpOf(env, critterId) {
  const r = await env.DB.prepare('SELECT COALESCE(SUM(xp), 0) AS xp FROM xp_log WHERE critter_id = ?').bind(critterId).first();
  return r.xp;
}

/** Species not raised yet come first; never the same one twice in a row. */
async function newEgg(env) {
  const { results } = await env.DB.prepare('SELECT species, name FROM critters ORDER BY id').all();
  const raised = new Set(results.map(r => r.species));
  const last = results.at(-1)?.species;
  const ids = SPECIES.map(s => s.id);
  const fresh = ids.filter(id => !raised.has(id));
  const species = pick(fresh.length ? fresh : ids.filter(id => id !== last));
  const used = new Set(results.map(r => r.name));
  const name = pick(NAMES.filter(n => !used.has(n)).concat(used.size >= NAMES.length ? NAMES : []));
  const variant = Math.random() < RARE_CHANCE ? 'rare' : 'normal';
  const r = await env.DB.prepare('INSERT INTO critters (species, variant, name, born_at) VALUES (?, ?, ?, ?) RETURNING *')
    .bind(species, variant, name, nowIso()).first();
  return r;
}

/** The critter being raised now; the first call (or the one after a graduation) brings an egg. */
async function current(env) {
  const c = await env.DB.prepare('SELECT * FROM critters WHERE graduated_on IS NULL ORDER BY id DESC LIMIT 1').first();
  return c || newEgg(env);
}

// born_at is UTC; count days from the local date it arrived (an egg at 9 PM is still "yesterday" the next day).
function describe(c, xp, today, tz) {
  const bornOn = localNow(tz, new Date(c.born_at)).date;
  const p = progress(xp);
  return {
    // The name stays a surprise until it hatches, for the app and for Claude alike.
    id: c.id, name: p.level === 0 ? '' : c.name, species: c.species, variant: c.variant, born_at: c.born_at, hatched_on: c.hatched_on,
    graduated_on: c.graduated_on, xp, ...p,
    days: Math.max(0, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(bornOn + 'T12:00:00Z')) / 864e5)),
  };
}

export async function summary(env) {
  const c = await current(env);
  return describe(c, await xpOf(env, c.id), localNow(env.TZ).date, env.TZ);
}

/**
 * Give the reward for completing `task` (its state before completion). Splits across a graduation:
 * what's left over goes to the new egg. Returns what the app needs to celebrate.
 */
export async function award(env, task, doneOn, completionId) {
  const { xp, why } = rewardFor(task, doneOn);
  return grant(env, { title: task.title, xp, why, completionId });
}

/** Add `xp` to the current critter. `completionId` or `source` ties it to what undo takes back. */
export async function grant(env, { title, xp, why = '', completionId = null, source = null }) {
  const today = localNow(env.TZ).date;
  let c = await current(env);
  const before = await xpOf(env, c.id);
  const add = (critterId, amount) => env.DB.prepare('INSERT INTO xp_log (critter_id, completion_id, task_title, xp, why, at, source) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(critterId, completionId, title, amount, why, nowIso(), source).run();
  const from = progress(before);
  let graduated = null;
  if (before + xp >= TOTAL) {
    await add(c.id, TOTAL - before);
    await env.DB.prepare('UPDATE critters SET graduated_on = ? WHERE id = ?').bind(today, c.id).run();
    graduated = describe({ ...c, graduated_on: today }, TOTAL, today, env.TZ);
    c = await newEgg(env);
    if (before + xp > TOTAL) await add(c.id, before + xp - TOTAL);
  } else {
    await add(c.id, xp);
  }
  const after = await xpOf(env, c.id);
  const to = progress(after);
  if (!graduated && from.level === 0 && to.level >= 1) {
    await env.DB.prepare('UPDATE critters SET hatched_on = ? WHERE id = ?').bind(today, c.id).run();
    c.hatched_on = today;
  }
  return {
    xp, why,
    levelUp: !graduated && to.level > from.level,
    hatched: !graduated && from.level === 0 && to.level >= 1,
    evolved: !graduated && from.level > 0 && to.stage !== from.stage,
    graduated,
    critter: describe(c, after, today, env.TZ),
  };
}

/** Undo: take back the XP a completion gave, unless that critter has already grown up and left. */
export const unaward = (env, completionId) => takeBack(env, 'l.completion_id = ?', completionId);
/** Same for XP given with a `source` (see grant). */
export const ungrant = (env, source) => takeBack(env, 'l.source = ?', source);

async function takeBack(env, where, value) {
  const { results } = await env.DB.prepare(`SELECT l.id, l.critter_id FROM xp_log l JOIN critters c ON c.id = l.critter_id
    WHERE ${where} AND c.graduated_on IS NULL`).bind(value).all();
  for (const r of results) {
    await env.DB.prepare('DELETE FROM xp_log WHERE id = ?').bind(r.id).run();
    if (progress(await xpOf(env, r.critter_id)).level === 0) {
      await env.DB.prepare('UPDATE critters SET hatched_on = NULL WHERE id = ?').bind(r.critter_id).run();
    }
  }
}

/**
 * The growth stages `c` has reached so far, oldest first, each with the local date it got there
 * (the egg: the day it arrived). Later stages are never included, so they stay a surprise.
 */
export async function stagesOf(env, c) {
  const reached = stagesReached(c.level);
  const { results } = await env.DB.prepare('SELECT xp, at FROM xp_log WHERE critter_id = ? ORDER BY id').bind(c.id).all();
  let sum = 0, i = 1;
  const on = [localNow(env.TZ, new Date(c.born_at)).date];
  for (const r of results) {
    sum += r.xp;
    while (i < reached.length && sum >= xpToLevel(reached[i].level)) on[i++] = localNow(env.TZ, new Date(r.at)).date;
  }
  return reached.map((s, n) => ({ ...s, on: on[n] || null }));
}

/** Current critter, its growth so far, its latest rewards, and everyone who has grown up and left. */
export async function details(env) {
  const now = await summary(env);
  const stages = await stagesOf(env, now);
  const recent = (await env.DB.prepare('SELECT task_title, xp, why, at FROM xp_log WHERE critter_id = ? ORDER BY id DESC LIMIT 8')
    .bind(now.id).all()).results;
  const { results } = await env.DB.prepare(`SELECT c.*, COUNT(l.id) AS tasks,
      (SELECT task_title FROM xp_log WHERE critter_id = c.id ORDER BY xp DESC, id LIMIT 1) AS best_title,
      (SELECT MAX(xp) FROM xp_log WHERE critter_id = c.id) AS best_xp
    FROM critters c LEFT JOIN xp_log l ON l.critter_id = c.id
    WHERE c.graduated_on IS NOT NULL GROUP BY c.id ORDER BY c.id DESC`).all();
  const alumni = results.map(c => ({
    ...describe(c, TOTAL, c.graduated_on, env.TZ), tasks: c.tasks, best: c.best_title ? { title: c.best_title, xp: c.best_xp } : null,
  }));
  return { ...now, stages, recent, alumni };
}

export async function rename(env, name) {
  const clean = String(name || '').trim().slice(0, 30);
  if (!clean) return summary(env);
  const c = await current(env);
  await env.DB.prepare('UPDATE critters SET name = ? WHERE id = ?').bind(clean, c.id).run();
  return summary(env);
}

/** One line for Claude (what-next can mention it). Says nothing about what it will grow into. */
export function sentence(s) {
  if (s.level === 0) return `The egg hasn't hatched yet: ${s.into}/${s.need} XP until it does.`;
  return `${s.name} is level ${s.level} of 20 (${s.need - s.into} XP to level ${s.level + 1}), raised for ${s.days} day${s.days === 1 ? '' : 's'}.`;
}
