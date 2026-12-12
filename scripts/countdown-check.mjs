// Local check of the Christmas countdown (README "Christmas countdown"): the "Change the sign to N days"
// item in My bedtime, its daily title, Turn off (archived) / Turn on (back, same task), and the cron fixing
// the title. Run between Nov 1 and Dec 24. Needs `wrangler dev --test-scheduled` running.
// Usage: node scripts/countdown-check.mjs [baseUrl]  (token from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { nowLocal } from '../src/push.js';
import { daysUntilChristmas, signTitle } from '../public/lib/countdown.js';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8787';
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const raw = (path, method = 'GET', body) => fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
const api = async (...a) => { const r = await raw(...a); const j = await r.json(); if (!r.ok) throw new Error(`${a[0]} ${r.status} ${JSON.stringify(j)}`); return j; };

const days = daysUntilChristmas(nowLocal('America/New_York').slice(0, 10));
if (days <= 0 || days > 55) { console.log('Run this in the 55 days before Christmas.'); process.exit(1); }

const before = await api('/api/countdown');
let bedtime = (await api('/api/routines')).find(r => /^my bedtime$/i.test(r.name.trim()));
const made = !bedtime;
if (made) bedtime = await api('/api/routines', 'POST', { name: 'My bedtime', emoji: '🛏️', window_start: '20:00', window_end: '23:00' });

let c = await api('/api/countdown', 'POST', { on: true });
assert.ok(c.task_id);
let t = await api(`/api/tasks/${c.task_id}`);
assert.equal(t.title, signTitle(days));
assert.equal(t.routine_id, bedtime.id);
assert.equal(t.status, 'active');
assert.equal(t.repeat, 'fixed');
const d = await api('/api/dashboard');
assert.equal(d.countdown.days, days);
assert.equal(d.countdown.at, undefined); // no notification time any more
console.log(`✓ on: "${t.title}" is in My bedtime (${days} days left)`);

c = await api('/api/countdown', 'POST', { on: false });
assert.equal((await api(`/api/tasks/${c.task_id}`)).status, 'archived');
c = await api('/api/countdown', 'POST', { on: true });
t = await api(`/api/tasks/${c.task_id}`);
assert.equal(t.status, 'active');
assert.equal(t.title, signTitle(days));
console.log('✓ Turn off archives the item; Turn on brings the same item back');

await api(`/api/tasks/${t.id}`, 'PATCH', { title: 'Change the sign to 99 days' }); // as if yesterday's title
await fetch(`${BASE}/__scheduled?cron=*+*+*+*+*`);
await new Promise(r => setTimeout(r, 1500));
assert.equal((await api(`/api/tasks/${t.id}`)).title, signTitle(days));
console.log('✓ the cron puts today\'s number on it');

if (made) { // a scratch DB: leave it as it was, without the test routine or item
  await api('/api/countdown', 'POST', { on: false });
  await api(`/api/tasks/${t.id}`, 'DELETE');
  await api(`/api/routines/${bedtime.id}`, 'DELETE');
  console.log('✓ cleaned up (countdown left off: turning it on now would add the item outside a routine)');
} else {
  await api('/api/countdown', 'POST', { on: before.on });
  console.log(`✓ cleaned up (countdown left ${before.on ? 'on' : 'off'})`);
}
