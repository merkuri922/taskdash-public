// Local check of leftovers: XP for adding / clearing, undo of both, the throw-out task at 8 days (ticking it
// = Gone, one reward), Gone ticking off that task, and date fixes. Needs `wrangler dev` running.
// Usage: node scripts/leftovers-check.mjs [baseUrl]  (token from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const api = async (path, method = 'GET', body) => {
  const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(`${path} ${r.status} ${JSON.stringify(j)}`), { status: r.status });
  return j;
};
const xp = async () => { const c = await api('/api/critter'); return c.xp + c.alumni.length * 1e6; };
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('en-CA'); };
const task = id => api(`/api/tasks/${id}`);

const made = [];
try {
  // Add with quick-add: +2 XP, listed oldest first.
  let x = await xp();
  const a = await api('/api/leftovers', 'POST', { text: 'T soup 2 days ago' }); made.push(a.leftover.id);
  assert.equal(a.leftover.name, 'T soup');
  assert.equal(a.leftover.made_on, daysAgo(2));
  assert.equal(a.reward.xp, 2);
  assert.equal(await xp(), x + 2);
  const b = await api('/api/leftovers', 'POST', { text: 'T chili' }); made.push(b.leftover.id);
  assert.equal(b.leftover.age, 'added today');
  const list = (await api('/api/leftovers')).filter(l => l.name.startsWith('T '));
  assert.deepEqual(list.map(l => l.name), ['T soup', 'T chili']);
  console.log('✓ add gives 2 XP, list is oldest first');

  // Undo of add removes it and the XP.
  x = await xp();
  await api(`/api/leftovers/${b.leftover.id}`, 'DELETE');
  assert.equal(await xp(), x - 2);
  assert.ok(!(await api('/api/leftovers')).some(l => l.id === b.leftover.id));
  console.log('✓ undo add takes back the XP');

  // Gone (no task): +2, restore takes it back.
  x = await xp();
  let g = await api(`/api/leftovers/${a.leftover.id}/gone`, 'POST');
  assert.equal(g.reward.xp, 2);
  assert.equal(await xp(), x + 2);
  await assert.rejects(api(`/api/leftovers/${a.leftover.id}/gone`, 'POST'), e => e.status === 409);
  await api(`/api/leftovers/${a.leftover.id}/restore`, 'POST');
  assert.equal(await xp(), x);
  assert.ok((await api('/api/leftovers')).some(l => l.id === a.leftover.id));
  console.log('✓ gone gives 2 XP; restore puts it back and takes the XP back');

  // 8 days old: a throw-out task appears.
  const old = await api('/api/leftovers', 'POST', { name: 'Chicken tacos T', made_on: daysAgo(9) }); made.push(old.leftover.id);
  let lo = (await api('/api/leftovers')).find(l => l.id === old.leftover.id);
  assert.equal(lo.old, true);
  assert.ok(lo.task_id, 'task made');
  let t = await task(lo.task_id);
  assert.equal(t.title, 'Throw out chicken tacos T (9 days old)');
  assert.deepEqual([t.tags, t.minutes, t.status], [['low_energy'], 2, 'active']);
  const dash = await api('/api/dashboard');
  assert.ok('meal' in dash);
  assert.ok([...dash.next, ...dash.more].some(x => x.id === t.id), 'on Do next');
  console.log('✓ 8+ days: low-energy 2-min throw-out task on Do next:', t.title);

  // Ticking the task = gone, with the leftover reward only.
  x = await xp();
  const c = await api(`/api/tasks/${t.id}/complete`, 'POST');
  assert.equal(c.reward.xp, 2);
  assert.equal(await xp(), x + 2);
  assert.ok(!(await api('/api/leftovers')).some(l => l.id === old.leftover.id), 'cleared from leftovers');
  await api(`/api/completions/${c.completionId}/undo`, 'POST');
  assert.equal(await xp(), x);
  assert.ok((await api('/api/leftovers')).some(l => l.id === old.leftover.id), 'back after undo');
  assert.equal((await task(t.id)).status, 'active');
  console.log('✓ ticking the task clears the leftover for 2 XP; undo restores both');

  // Gone on the page ticks the task off (still one reward); restore reopens it.
  x = await xp();
  g = await api(`/api/leftovers/${old.leftover.id}/gone`, 'POST');
  assert.equal(g.reward.xp, 2);
  assert.equal(await xp(), x + 2);
  assert.equal((await task(t.id)).status, 'done');
  await api(`/api/leftovers/${old.leftover.id}/restore`, 'POST');
  assert.equal(await xp(), x);
  assert.equal((await task(t.id)).status, 'active');
  console.log('✓ Gone ticks off the task (one reward); restore reopens it');

  // Snoozed task: Gone still works. No duplicate task on later dashboards.
  await api(`/api/tasks/${t.id}/snooze`, 'POST', { until: daysAgo(-1) });
  await api('/api/dashboard');
  lo = (await api('/api/leftovers')).find(l => l.id === old.leftover.id);
  assert.equal(lo.task_id, t.id, 'same task');
  console.log('✓ one task per leftover, snooze keeps it');

  // Fixing the date to a younger one removes the task; fixing the name renames it.
  await api(`/api/leftovers/${old.leftover.id}`, 'PATCH', { made_on: daysAgo(3) });
  await assert.rejects(task(t.id), e => e.status === 404);
  lo = await api(`/api/leftovers/${old.leftover.id}`, 'PATCH', { name: 'Tacos T', made_on: daysAgo(10) });
  t = await task(lo.task_id);
  assert.equal(t.title, 'Throw out tacos T (10 days old)');
  await assert.rejects(api(`/api/leftovers/${old.leftover.id}`, 'PATCH', { made_on: daysAgo(-2) }), e => e.status === 400);
  console.log('✓ date and name fixes keep the task in step; no future dates');

  // Dismissing a meal card.
  assert.deepEqual(await api('/api/meal/dismiss', 'POST', { kind: 'lunch' }), { ok: true });
  await assert.rejects(api('/api/meal/dismiss', 'POST', { kind: 'brunch' }), e => e.status === 400);
  console.log('✓ meal card dismiss');
} finally {
  for (const id of made) await api(`/api/leftovers/${id}`, 'DELETE').catch(() => {});
}
console.log('leftovers check passed');
