// Local check of NFC tag taps (POST /api/tasks/:id/tap): completes once a day, repeat scans are refused
// without XP, undo allows a fresh tap. Needs `wrangler dev` running.
// Usage: node scripts/tap-check.mjs [baseUrl]  (token from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const api = async (path, method = 'GET', body) => {
  const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const xp = async () => (await api('/api/critter')).xp;

const made = [];
const undo = [];
try {
  const daily = await api('/api/tasks', 'POST', { title: 'T brush teeth', repeat: 'fixed', every_n: 1, every_unit: 'day' }); made.push(daily.id);
  const once = await api('/api/tasks', 'POST', { title: 'T one-off' }); made.push(once.id);
  const chore = await api('/api/tasks', 'POST', { title: 'T chore', repeat: 'flex', ideal_days: 3, max_days: 7 }); made.push(chore.id);

  const x0 = await xp();
  let r = await api(`/api/tasks/${daily.id}/tap`, 'POST');
  assert.equal(r.done, true);
  assert.match(r.message, /^T brush teeth ✓ \+\d+ XP\. /);
  undo.push(r.completionId);
  const x1 = await xp();
  assert.ok(x1 > x0 || r.reward.graduated);
  console.log('✓ first tap completes:', r.message);

  r = await api(`/api/tasks/${daily.id}/tap`, 'POST');
  assert.equal(r.done, false);
  assert.equal(r.message, 'T brush teeth: already done today ✓');
  assert.equal(await xp(), x1);
  console.log('✓ second tap the same day is refused, no XP:', r.message);

  await api(`/api/completions/${undo.pop()}/undo`, 'POST');
  r = await api(`/api/tasks/${daily.id}/tap`, 'POST');
  assert.equal(r.done, true); undo.push(r.completionId);
  console.log('✓ after undo, a tap counts again');

  r = await api(`/api/tasks/${once.id}/tap`, 'POST'); assert.equal(r.done, true); undo.push(r.completionId);
  r = await api(`/api/tasks/${once.id}/tap`, 'POST');
  assert.equal(r.done, false); assert.equal(r.message, 'T one-off: already done ✓');
  console.log('✓ one-off: once only');

  r = await api(`/api/tasks/${chore.id}/tap`, 'POST'); assert.equal(r.done, true); undo.push(r.completionId);
  r = await api(`/api/tasks/${chore.id}/tap`, 'POST'); assert.equal(r.done, false);
  console.log('✓ flex chore: once a day');

  const inbox = await api('/api/capture', 'POST', { title: 'T inbox item' }); made.push(inbox.id);
  r = await api(`/api/tasks/${inbox.id}/tap`, 'POST');
  assert.equal(r.done, false); assert.match(r.message, /isn't on your list/);
  console.log('✓ inbox item is not completed:', r.message);
} finally {
  for (const c of undo.reverse()) await api(`/api/completions/${c}/undo`, 'POST').catch(() => {});
  for (const id of made) await api(`/api/tasks/${id}`, 'DELETE').catch(() => {});
}
console.log('tap check passed');
