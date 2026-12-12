// Local check of routines (README "Routines"): checklist cards, rolling into the next routine, lapsing,
// tick / untick, reorder, validation, grouped check_at reminders from the cron, deleting a routine.
// Needs `wrangler dev --test-scheduled` running. Usage: node scripts/routine-check.mjs [baseUrl]  (token from .dev.vars)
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
const t = m => addMinutes(now, m);
if (t(-60).slice(0, 10) !== today || t(120).slice(0, 10) !== today) {
  console.log('Run this between 1 AM and 10 PM: the routines need to fit in one day.');
  process.exit(1);
}
const hm = s => s.slice(11, 16);

const A = await api('/api/routines', 'POST', { name: 'RC after dinner', emoji: '🍽️', window_start: hm(t(-60)), window_end: hm(t(-10)) });
const C = await api('/api/routines', 'POST', { name: 'RC mine', emoji: '🛏️', window_start: hm(t(30)), window_end: hm(t(120)) });
const B = await api('/api/routines', 'POST', { name: 'RC bedtime', emoji: '🌙', window_start: hm(t(-10)), window_end: hm(t(30)), rolls_into: C.id });
await api(`/api/routines/${A.id}`, 'PATCH', { rolls_into: B.id });
console.log('✓ routines created');

assert.equal((await raw('/api/routines', 'POST', { name: 'bad', window_start: '20:00', window_end: '19:00' })).status, 400);
assert.equal((await raw(`/api/routines/${C.id}`, 'PATCH', { rolls_into: A.id })).status, 400); // A → B → C → A
assert.equal((await raw('/api/tasks', 'POST', { title: 'bad', routine_id: 99999 })).status, 400);
assert.equal((await raw('/api/tasks', 'POST', { title: 'bad', routine_id: A.id, carry: 'maybe' })).status, 400);
console.log('✓ validation: same-day window, no loops, routine must exist, carry values');

const daily = { repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: today };
const a1 = await api('/api/tasks', 'POST', { title: 'RC PJs', ...daily, routine_id: A.id, carry: 'roll' });
const a2 = await api('/api/tasks', 'POST', { title: 'RC snack (lapses)', ...daily, routine_id: A.id });
const b1 = await api('/api/tasks', 'POST', { title: 'RC story', ...daily, routine_id: B.id, carry: 'roll', check_at: hm(t(-1)) });
const b2 = await api('/api/tasks', 'POST', { title: 'RC patch', repeat: 'flex', ideal_days: 7, max_days: 7, last_done: addMinutes(now, -7 * 24 * 60).slice(0, 10), routine_id: B.id, carry: 'keep', check_at: hm(t(-1)) });
const b3 = await api('/api/tasks', 'POST', { text: 'RC goodnight daily 7-8pm', routine_id: B.id });
const c1 = await api('/api/tasks', 'POST', { title: 'RC oats', ...daily, routine_id: C.id, carry: 'keep' });
assert.deepEqual([a1.routine_pos, a2.routine_pos, b1.routine_pos, b2.routine_pos, b3.routine_pos], [1, 2, 1, 2, 3]);
assert.equal(b3.window_start, null); // a routine item has no window of its own
assert.equal(b3.remind_at, null); // ...and no reminder unless it has check_at
assert.equal(b1.remind_at, `${today}T${hm(t(-1))}`);
console.log('✓ items: added at the end of their routine, window dropped, check_at sets the reminder');

let d = await api('/api/dashboard');
const g = d.next[0];
assert.equal(g.id, `routine-${B.id}`);
assert.deepEqual(g.items.map(x => x.id), [a1.id, b1.id, b2.id, b3.id]);
assert.equal(g.items[0].from_routine, 'RC after dinner');
assert.ok(d.later.some(x => x.id === `routine-${C.id}`));
assert.ok(![...d.next, ...d.more].some(x => [a1.id, a2.id, b1.id, c1.id].includes(x.id)));
assert.equal((await api(`/api/tasks/${a2.id}`)).due_on, tomorrow); // lapsed when After dinner ended
console.log('✓ dashboard: open routine is one card, rolled item on top, next routine under Later today, lapsed item moved on');

const done = await api(`/api/tasks/${b3.id}/complete`, 'POST', {});
assert.equal(done.reward.xp, 2);
d = await api('/api/dashboard');
let grp = d.routines.find(x => x.routine_id === B.id);
assert.deepEqual(grp.done.map(x => x.id), [b3.id]);
assert.equal(grp.left, 3);
await api(`/api/tasks/${b3.id}/untick`, 'POST');
d = await api('/api/dashboard');
grp = d.routines.find(x => x.routine_id === B.id);
assert.equal(grp.done.length, 0);
assert.equal(grp.left, 4);
assert.equal((await raw(`/api/tasks/${b3.id}/untick`, 'POST')).status, 404);
console.log('✓ tick shows it done in the checklist (2 XP); untick puts it back');

await api(`/api/tasks/${a1.id}/complete`, 'POST', {}); // rolled in from After dinner, ticked at bedtime
d = await api('/api/dashboard');
grp = d.routines.find(x => x.routine_id === B.id);
assert.deepEqual(grp.done.map(x => [x.id, x.from_routine]), [[a1.id, 'RC after dinner']]);
assert.equal(grp.left, 3);
await api(`/api/tasks/${a1.id}/untick`, 'POST');
d = await api('/api/dashboard');
grp = d.routines.find(x => x.routine_id === B.id);
assert.deepEqual([grp.done.length, grp.items[0].id], [0, a1.id]);
console.log('✓ a rolled-in item ticked at bedtime stays ticked in that checklist; untick puts it back on top');

const re = await api(`/api/routines/${B.id}/order`, 'PUT', { ids: [b3.id, b1.id] });
assert.deepEqual(re.items.map(x => x.id), [b3.id, b1.id, b2.id]);
assert.equal((await raw(`/api/routines/${B.id}/order`, 'PUT', { ids: [a1.id] })).status, 400);
console.log('✓ reorder (items left out keep their order after the others)');

// cron: both check reminders are due; the dev log shows them going out as one "Not ticked off yet" message
await fetch(`${BASE}/__scheduled?cron=*+*+*+*+*`);
await new Promise(r => setTimeout(r, 1500));
for (const x of [b1, b2]) { const y = await api(`/api/tasks/${x.id}`); assert.equal(y.reminded, y.remind_at); }
console.log('✓ cron marked the check reminders as sent (look for one check- entry in the dev log)');

await api(`/api/routines/${A.id}`, 'DELETE');
const freed = await api(`/api/tasks/${a1.id}`);
assert.equal(freed.routine_id, null);
assert.equal((await api(`/api/routines/${B.id}`)).items.length, 3);
console.log('✓ deleting a routine leaves its items as ordinary tasks');

for (const x of [a1, a2, b1, b2, b3, c1]) await api(`/api/tasks/${x.id}`, 'DELETE');
for (const r of [B, C]) await api(`/api/routines/${r.id}`, 'DELETE');
console.log('✓ cleaned up');
