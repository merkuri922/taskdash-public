import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySchedule, completeTask } from '../public/lib/schedule.js';
import { rank } from '../public/lib/rank.js';
import { chainOf, inSeason, lapseAt, normMonths, placeCheck, placeItem, rollItem } from '../public/lib/routines.js';
import { rewardFor } from '../public/lib/xp.js';

const TODAY = '2026-11-15'; // a Sunday
const at = (hm, date = TODAY) => {
  const [h, m] = hm.split(':').map(Number);
  return { date, hour: h, minute: m, weekday: new Date(date + 'T12:00:00Z').getUTCDay() };
};
const R = [
  { id: 1, name: 'After dinner', emoji: '🍽️', window_start: '17:30', window_end: '19:30', rolls_into: 2, sort: 0 },
  { id: 2, name: 'Kid bedtime', emoji: '🌙', window_start: '19:30', window_end: '20:00', rolls_into: 3, sort: 1 },
  { id: 3, name: 'My bedtime', emoji: '🛏️', window_start: '20:00', window_end: '23:00', rolls_into: null, sort: 2 },
];
const byId = new Map(R.map(r => [r.id, r]));
const task = o => placeCheck(applySchedule({ status: 'active', tags: [], importance: 0, repeat: 'none', created_at: `${TODAY}T00:00:00Z`, ...o }), TODAY);
const daily = o => task({ repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: TODAY, ...o });

const items = () => [
  daily({ id: 1, title: 'PJs', routine_id: 1, routine_pos: 1, carry: 'roll' }),
  daily({ id: 2, title: 'Snack', routine_id: 1, routine_pos: 2, carry: 'roll' }),
  task({ id: 3, title: 'Fish', repeat: 'flex', ideal_days: 7, max_days: 7, last_done: '2026-11-08', routine_id: 2, routine_pos: 1, carry: 'keep', check_at: '19:50' }),
  daily({ id: 4, title: 'Story', routine_id: 2, routine_pos: 2, carry: 'roll', check_at: '19:50' }),
  daily({ id: 5, title: 'Goodnight', routine_id: 2, routine_pos: 3 }),
  daily({ id: 6, title: 'Heat', routine_id: 2, routine_pos: 4, months: '1,2,3,4,10,11,12' }),
  daily({ id: 7, title: 'Stretch', routine_id: 3, routine_pos: 1 }),
  daily({ id: 8, title: 'Teeth', routine_id: 3, routine_pos: 2, last_done: TODAY, due_on: '2026-11-16' }), // brushed this morning
  task({ id: 9, title: 'Oats', repeat: 'fixed', on_days: '0', due_on: TODAY, routine_id: 3, routine_pos: 3, carry: 'keep' }),
  task({ id: 10, title: 'Call dentist' }),
];
const dash = (hm, tasks = items(), date = TODAY) => rank(tasks, at(hm, date), { top: 100, routines: R });
const group = (d, id) => d.routines.find(g => g.routine_id === id);
const ids = list => list.map(t => t.id);

test('chains: lapse stays home, roll goes one routine on, keep follows to the end', () => {
  const [pj, , patch, , goodnight] = items();
  assert.deepEqual(chainOf(goodnight, byId).map(r => r.id), [2]);
  assert.deepEqual(chainOf(pj, byId).map(r => r.id), [1, 2]);
  assert.deepEqual(chainOf(patch, byId).map(r => r.id), [2, 3]);
  assert.deepEqual(chainOf({ ...pj, repeat: 'flex', carry: 'lapse' }, byId).map(r => r.id), [1, 2, 3]); // flex can't lapse: keeps
});

test('before dinner: each routine waits under Later today as one card, nothing on Do next', () => {
  const d = dash('16:00');
  assert.deepEqual(ids(d.next), [10]);
  assert.deepEqual(d.later.map(t => t.id), ['routine-1', 'routine-2', 'routine-3']);
  assert.deepEqual(ids(group(d, 2).items), [3, 4, 5, 6]);
  assert.deepEqual(ids(group(d, 3).done), [8]); // teeth already ticked
  assert.equal(group(d, 3).total, 3);
  assert.ok(!d.upcoming.some(t => t.routine_id)); // tomorrow's teeth doesn't clutter Coming up
});

test('open routine is one card on top of Do next; it does not count toward the badge', () => {
  const d = dash('18:00');
  assert.equal(d.next[0].id, 'routine-1');
  assert.deepEqual(ids(d.next[0].items), [1, 2]);
  assert.equal(d.next[0].why, 'until 7:30 PM');
  assert.equal(d.pressing, 0);
});

test('open routine stays on top even when a deadline or window task scores higher', () => {
  const d = dash('18:00', [...items(),
    task({ id: 11, title: 'Pay bill', deadline: TODAY, importance: 2 }),
    daily({ id: 12, title: 'Heat down', window_start: '17:00', window_end: '22:00' })]);
  assert.equal(d.next[0].id, 'routine-1');
  assert.ok(ids(d.next).includes(11) && ids(d.next).includes(12));
});

test('at bedtime, unfinished after-dinner items roll in at the top', () => {
  const d = dash('19:40');
  const g = d.next[0];
  assert.equal(g.id, 'routine-2');
  assert.deepEqual(ids(g.items), [1, 2, 3, 4, 5, 6]);
  assert.equal(g.items[0].from_routine, 'After dinner');
  assert.ok(!d.routines.some(x => x.routine_id === 1 && x.left)); // After dinner has nothing left of its own
});

test('my bedtime gets only the must-dos; the rest lapsed', () => {
  const d = dash('20:10');
  const g = d.next[0];
  assert.equal(g.id, 'routine-3');
  assert.deepEqual(ids(g.items), [3, 4, 7, 9]); // fish, the kid's story (rolled), then my stretch, oats
  assert.equal(placeItem(items()[0], byId, `${TODAY}T20:10`).state, 'gone'); // PJs
  assert.equal(placeItem(items()[4], byId, `${TODAY}T20:10`).state, 'gone'); // goodnight
});

test('after the last routine, kept items become normal tasks; the rest is gone', () => {
  const d = dash('23:30');
  assert.deepEqual(ids(d.next).sort(), [10, 3, 9].sort());
  assert.ok(!d.routines.some(g => g.left));
  // next morning: still there, pressing; tonight they're back in their routine
  const morning = dash('08:00', items(), '2026-11-16');
  assert.ok(ids(morning.next).includes(3) && ids(morning.next).includes(9));
  const tonight = dash('19:40', items(), '2026-11-16');
  assert.ok(ids(group(tonight, 2).items).includes(3));
});

test('seasonal items are hidden outside their months', () => {
  assert.ok(inSeason({ months: '1,2,3,4,10,11,12' }, '2026-11-15'));
  assert.ok(!inSeason({ months: '1,2,3,4,10,11,12' }, '2026-07-01'));
  assert.ok(inSeason({ months: null }, '2026-07-01'));
  assert.equal(normMonths([12, 1, 1, 13, 'x']), '1,12');
  assert.equal(normMonths('1,2,3,4,5,6,7,8,9,10,11,12'), null); // every month = no season
  const july = rank(items().map(t => ({ ...t, due_on: '2026-07-01' })), at('19:40', '2026-07-01'), { routines: R });
  assert.ok(!ids(group(july, 2).items).includes(6));
});

test('ticking one off shows it as done in its checklist', () => {
  const list = items();
  completeTask(list[4], TODAY); // goodnight
  placeCheck(list[4], TODAY);
  const g = group(dash('19:40', list), 2);
  assert.deepEqual(ids(g.done), [5]);
  assert.equal(g.left, 5);
});

test('a rolled-in item ticked in a later routine stays ticked there, in place', () => {
  const list = items();
  const pjs = list[0];
  assert.equal(placeItem(pjs, byId, `${TODAY}T19:40`).routine.id, 2); // rolled into Kid bedtime
  completeTask(pjs, TODAY);
  pjs.done_in = 2; // completeTask on the server records where it was ticked
  const g = group(dash('19:45', list), 2);
  assert.ok(ids(g.done).includes(1));
  assert.equal(g.done.find(t => t.id === 1).from_routine, 'After dinner');
  assert.ok(!group(dash('19:45', list), 1)?.done.some(t => t.id === 1));
  // ticked in its own routine: stays there as before
  const home = items();
  completeTask(home[1], TODAY);
  assert.deepEqual(ids(group(dash('18:00', home), 1).done), [2]);
});

test('everything ticked: the card leaves Do next', () => {
  const list = items();
  for (const t of list.filter(t => t.routine_id === 1)) completeTask(t, TODAY);
  const d = dash('18:00', list);
  assert.ok(!d.next.some(t => t.id === 'routine-1'));
  assert.equal(group(d, 1).left, 0);
});

test('lapse times and the cron roll', () => {
  const [pj, , patch, med, goodnight] = items();
  assert.equal(lapseAt(goodnight, byId, TODAY), `${TODAY}T20:00`);
  assert.equal(lapseAt(pj, byId, TODAY), `${TODAY}T20:00`);
  assert.equal(lapseAt(med, byId, TODAY), `${TODAY}T23:00`);
  assert.equal(lapseAt(patch, byId, TODAY), null);
  assert.equal(rollItem(med, byId, `${TODAY}T22:59`), false);
  assert.equal(rollItem(med, byId, `${TODAY}T23:00`), true);
  assert.equal(med.due_on, '2026-11-16');
  assert.equal(rollItem(goodnight, byId, '2026-11-18T08:00'), true); // several days missed at once
  assert.equal(goodnight.due_on, '2026-11-18');
});

test('check_at reminds on the due day, and again daily for a kept item that was missed', () => {
  const [, , patch, med, goodnight] = items();
  assert.equal(med.remind_at, `${TODAY}T19:50`);
  assert.equal(patch.remind_at, `${TODAY}T19:50`);
  assert.equal(goodnight.remind_at, null);
  assert.equal(placeCheck({ ...patch }, '2026-11-17').remind_at, '2026-11-17T19:50');
  const done = placeCheck(completeTask({ ...med }, TODAY), TODAY);
  assert.equal(done.remind_at, '2026-11-16T19:50');
  assert.equal(placeCheck({ ...goodnight, window_start: '19:00', window_end: '20:00' }, TODAY).window_start, null);
});

test('routine items give a little XP each', () => {
  assert.deepEqual(rewardFor(items()[4], TODAY), { xp: 2, why: 'routine' });
});

test('show_early: a routine item is on Do next all day, then in its checklist if still not done', () => {
  const teeth = () => daily({ id: 8, title: 'Teeth', routine_id: 3, routine_pos: 2, show_early: 1 });
  const list = () => [...items().filter(t => t.id !== 8), teeth()];
  const morning = dash('08:00', list());
  const t = morning.next.find(x => x.id === 8);
  assert.ok(t, 'on Do next in the morning');
  assert.equal(t.why, 'or in My bedtime from 8 PM');
  assert.equal(morning.pressing, 0); // the routine is its "by when": no badge
  assert.ok(!ids(group(morning, 3).items).includes(8)); // not twice
  assert.equal(placeItem(teeth(), byId, `${TODAY}T19:59`).state, 'early');
  // still not done at bedtime: only in the checklist
  const bed = dash('20:10', list());
  assert.ok(!ids(bed.next).includes(8));
  assert.ok(ids(group(bed, 3).items).includes(8));
  // brushed in the morning: shows ticked in the checklist, nothing left to do tonight
  const done = list();
  placeCheck(completeTask(done.find(x => x.id === 8), TODAY), TODAY);
  const after = dash('08:05', done);
  assert.ok(!ids(after.next).includes(8));
  assert.deepEqual(ids(group(dash('20:10', done), 3).done), [8]);
  // without the setting it waits for the checklist
  assert.equal(placeItem({ ...teeth(), show_early: 0 }, byId, `${TODAY}T08:00`).state, 'before');
});
