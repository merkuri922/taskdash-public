// Local check of the reminder cron: which tasks fire, stale/snoozed skipped, no repeats, remind-later,
// old-key subscriptions dropped. Needs `wrangler dev --test-scheduled` running; uses the LOCAL database only.
// Usage: node scripts/cron-check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nowLocal, addMinutes } from '../src/push.js';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const api = async (path, method = 'GET', body) => {
  const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const d1 = sql => execSync(`wrangler d1 execute taskdash --local --json --command "${sql}"`, { cwd: DIR, encoding: 'utf8' });
const cron = () => fetch(`${BASE}/__scheduled?cron=*+*+*+*+*`).then(r => r.text());

const now = nowLocal('America/New_York');
const tomorrow = addMinutes(now, 24 * 60).slice(0, 10);
const mk = (title, extra) => api('/api/tasks', 'POST', { title, ...extra });

const key = (await api('/api/push/key')).key;
assert.equal(key.length, 87);
console.log('✓ /api/push/key serves a P-256 public key');

// Two fake devices: one under the current token, one under an "old" token fingerprint.
await api('/api/push/subscribe', 'POST', { endpoint: 'https://example.com/push/current', keys: { p256dh: key, auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, label: 'cron-check' });
d1("INSERT OR REPLACE INTO push_subs VALUES ('https://example.com/push/old', 'x', 'y', 'old', 'stale-fp', '2026-01-01')");

const due = await mk('CRON due now', { remind_at: addMinutes(now, -1) });
const stale = await mk('CRON stale', { remind_at: addMinutes(now, -13 * 60) });
const snoozed = await mk('CRON snoozed', { remind_at: addMinutes(now, -1), snooze_until: tomorrow });
const future = await mk('CRON future', { remind_at: addMinutes(now, 30) });
const done = await mk('CRON done', { remind_at: addMinutes(now, -1), status: 'done' });

await cron();
await new Promise(r => setTimeout(r, 1500));
const get = id => api(`/api/tasks/${id}`);
assert.equal((await get(due.id)).reminded, due.remind_at);
assert.equal((await get(stale.id)).reminded, stale.remind_at);
assert.equal((await get(snoozed.id)).reminded, snoozed.remind_at);
assert.equal((await get(future.id)).reminded, null);
assert.equal((await get(done.id)).reminded, null);
console.log('✓ due, stale and snoozed are marked; future and done untouched');

const subs = JSON.parse(d1("SELECT endpoint FROM push_subs WHERE endpoint LIKE 'https://example.com/%'"))[0].results.map(r => r.endpoint);
assert.deepEqual(subs, ['https://example.com/push/current']);
console.log('✓ subscription from an old access token was dropped');

const later = await api(`/api/tasks/${due.id}/remind-later`, 'POST', { minutes: 60 });
assert.equal(later.remind_at, addMinutes(nowLocal('America/New_York'), 60));
assert.notEqual(later.reminded, later.remind_at);
console.log(`✓ remind-later moved the reminder to ${later.remind_at} (will fire again)`);

// Fixed repeat: completing moves remind_at to the next occurrence, which re-arms it.
const rep = await mk('CRON weekly', { repeat: 'fixed', every_n: 1, every_unit: 'week', due_on: now.slice(0, 10), remind_at: addMinutes(now, -1) });
await cron();
await new Promise(r => setTimeout(r, 1500));
assert.equal((await get(rep.id)).reminded, rep.remind_at);
const next = (await api(`/api/tasks/${rep.id}/complete`, 'POST', {})).task;
assert.equal(next.remind_at, `${next.due_on}${rep.remind_at.slice(10)}`);
assert.notEqual(next.reminded, next.remind_at);
console.log(`✓ completing a weekly task re-arms its reminder for ${next.remind_at}`);

for (const t of [due, stale, snoozed, future, done, rep]) await api(`/api/tasks/${t.id}`, 'DELETE');
await api('/api/push/unsubscribe', 'POST', { endpoint: 'https://example.com/push/current' });
console.log('✓ cleaned up');
