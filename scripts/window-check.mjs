// Local check of window tasks: Do next / Later today / lapse, early tick-off, validation, grouped cron reminders.
// Needs `wrangler dev --test-scheduled` running. Usage: node scripts/window-check.mjs [baseUrl]  (token from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { nowLocal, addMinutes } from '../src/push.js';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const raw = (path, method = 'GET', body) => fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
const api = async (...a) => { const r = await raw(...a); const j = await r.json(); if (!r.ok) throw new Error(`${a[0]} ${r.status} ${JSON.stringify(j)}`); return j; };

const now = nowLocal('America/New_York');
const today = now.slice(0, 10);
const tomorrow = addMinutes(now, 24 * 60).slice(0, 10);
const hm = s => s.slice(11, 16);
const win = (a, b) => ({ repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: today, window_start: hm(a), window_end: hm(b) });

const open = await api('/api/tasks', 'POST', { title: 'W open', ...win(addMinutes(now, -30), addMinutes(now, 60)) });
const later = await api('/api/tasks', 'POST', { text: 'W later daily 11-11:30pm' });
const closed = await api('/api/tasks', 'POST', { title: 'W closed', ...win(addMinutes(now, -120), addMinutes(now, -60)) });
const g1 = await api('/api/tasks', 'POST', { title: 'W group A', ...win(addMinutes(now, -1), addMinutes(now, 90)) });
const g2 = await api('/api/tasks', 'POST', { title: 'W group B', ...win(addMinutes(now, -1), addMinutes(now, 90)) });
assert.equal(later.window_start, '23:00');
assert.equal(later.remind_at, `${today}T23:00`);
console.log('✓ created via fields and quick-add');

let d = await api('/api/dashboard');
const ids = sec => d[sec].map(t => t.id);
assert.ok(ids('next').includes(open.id) && ids('next').includes(g1.id));
assert.ok(ids('later').includes(later.id));
assert.ok(!ids('next').includes(closed.id) && !ids('later').includes(closed.id));
const c = await api(`/api/tasks/${closed.id}`);
assert.equal(c.due_on, tomorrow);
assert.equal(c.remind_at.slice(0, 10), tomorrow);
console.log('✓ dashboard: open in Do next, later in Later today, closed one rolled to tomorrow');

const done = await api(`/api/tasks/${later.id}/complete`, 'POST', {});
assert.equal(done.task.due_on, tomorrow);
assert.equal(done.task.status, 'active');
console.log('✓ ticking off early moves it to tomorrow');

assert.equal((await raw('/api/tasks', 'POST', { title: 'bad', window_start: '21:00' })).status, 400);
assert.equal((await raw('/api/tasks', 'POST', { title: 'bad', repeat: 'flex', ideal_days: 3, on_days: '12' })).status, 400);
const days = await api('/api/tasks', 'POST', { text: 'W days every sat 9-10am' });
assert.equal(days.repeat, 'fixed');
const sat = await api('/api/tasks', 'POST', { text: 'W sat only every sat, sun 9-10am' });
assert.equal(sat.on_days, '06');
console.log('✓ validation and weekday sets');

// cron: marks the reminders sent; the dev log shows the two that open together going out as one message
await fetch(`${BASE}/__scheduled?cron=*+*+*+*+*`);
await new Promise(r => setTimeout(r, 1500));
for (const t of [g1, g2, open]) assert.equal((await api(`/api/tasks/${t.id}`)).reminded, (await api(`/api/tasks/${t.id}`)).remind_at);
console.log('✓ cron marked window reminders as sent');

for (const t of [open, later, closed, g1, g2, days, sat]) await api(`/api/tasks/${t.id}`, 'DELETE');
console.log('✓ cleaned up');
