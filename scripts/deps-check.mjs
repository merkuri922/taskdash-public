// Local check of task dependencies (blocked_by): hiding, validation, unblock on completion, undo, MCP-free.
// Needs `wrangler dev` running. Usage: node scripts/deps-check.mjs [baseUrl]  (token from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const raw = (path, method = 'GET', body) => fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
const api = async (...a) => { const r = await raw(...a); const j = await r.json(); if (!r.ok) throw new Error(`${a[0]} ${r.status} ${JSON.stringify(j)}`); return j; };
const status = async (...a) => (await raw(...a)).status;

const made = [];
try {
  const buy = await api('/api/tasks', 'POST', { title: 'D buy oil' }); made.push(buy.id);
  const chore = await api('/api/tasks', 'POST', { title: 'D water filter', repeat: 'flex', ideal_days: 1, max_days: 2 }); made.push(chore.id);
  const oil = await api('/api/tasks', 'POST', { title: 'D oil shaver', blocked_by: [buy.id] }); made.push(oil.id);
  assert.deepEqual(oil.blocked_by, [buy.id]);

  let d = await api('/api/dashboard');
  const ids = sec => d[sec].map(t => t.id);
  assert.ok(ids('blocked').includes(oil.id) && ![...ids('next'), ...ids('more')].includes(oil.id));
  console.log('✓ blocked task is under "Waiting on another task", not Do next');

  assert.equal(await status(`/api/tasks/${oil.id}`, 'PATCH', { blocked_by: [oil.id] }), 400);
  assert.equal(await status(`/api/tasks/${oil.id}`, 'PATCH', { blocked_by: [999999] }), 400);
  assert.equal(await status(`/api/tasks/${buy.id}`, 'PATCH', { blocked_by: [oil.id] }), 400);
  console.log('✓ rejects self, missing and looping blockers');

  const c = await api(`/api/tasks/${buy.id}/complete`, 'POST', {});
  assert.deepEqual((await api(`/api/tasks/${oil.id}`)).blocked_by, []);
  d = await api('/api/dashboard');
  assert.ok([...ids('next'), ...ids('more')].includes(oil.id));
  console.log('✓ completing the blocker unblocks it');

  await api(`/api/completions/${c.completionId}/undo`, 'POST');
  assert.deepEqual((await api(`/api/tasks/${oil.id}`)).blocked_by, [buy.id]);
  console.log('✓ undo puts the dependency back');

  // A repeating blocker stays active but still releases its dependents when ticked off.
  await api(`/api/tasks/${oil.id}`, 'PATCH', { blocked_by: [chore.id] });
  await api(`/api/tasks/${chore.id}/complete`, 'POST', {});
  assert.deepEqual((await api(`/api/tasks/${oil.id}`)).blocked_by, []);
  console.log('✓ repeating blocker releases on completion');

  await api(`/api/tasks/${oil.id}`, 'PATCH', { blocked_by: [buy.id], title: 'D oil shaver!' });
  await api(`/api/tasks/${buy.id}`, 'PATCH', { status: 'archived' });
  d = await api('/api/dashboard');
  assert.ok(!ids('blocked').includes(oil.id));
  console.log('✓ archived blocker no longer blocks');
} finally {
  for (const id of made) await raw(`/api/tasks/${id}`, 'DELETE');
}
console.log('All dependency checks passed.');
