import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickAdd, parseDate } from '../public/lib/parse.js';
import { applySchedule, completeTask } from '../public/lib/schedule.js';
import { rank, scoreTask } from '../public/lib/rank.js';
import { addDays, localNow } from '../public/lib/dates.js';

const TODAY = '2026-11-03'; // a Tuesday
const now = (hour, date = TODAY, weekday = 2) => ({ date, hour, minute: 0, weekday });
const task = o => applySchedule({ id: 1, title: 't', status: 'active', tags: [], importance: 0, repeat: 'none',
  created_at: `${TODAY}T00:00:00Z`, ...o });

test('localNow uses the configured time zone', () => {
  const n = localNow('America/New_York', new Date('2026-11-04T03:30:00Z'));
  assert.deepEqual(n, { date: '2026-11-03', hour: 22, minute: 30, weekday: 2 });
});

test('parseDate', () => {
  assert.equal(parseDate('tomorrow', TODAY), '2026-11-04');
  assert.equal(parseDate('fri', TODAY), '2026-11-06');
  assert.equal(parseDate('tue', TODAY), '2026-11-10');
  assert.equal(parseDate('next mon', TODAY), '2026-11-09');
  assert.equal(parseDate('in 2 weeks', TODAY), '2026-11-17');
  assert.equal(parseDate('11/30', TODAY), '2026-11-30');
  assert.equal(parseDate('jan 5', TODAY), '2027-01-05');
  assert.equal(parseDate('5th jan', TODAY), '2027-01-05');
});

test('quick-add: flexible chore with tags and minutes', () => {
  const p = parseQuickAdd('Water plants every 7-21 days #low 5m', TODAY);
  assert.deepEqual(p, { tags: ['low_energy'], minutes: 5, repeat: 'flex', ideal_days: 7, max_days: 21, title: 'Water plants' });
});

test('quick-add: deadline, importance, reminder', () => {
  const p = parseQuickAdd('Renew registration by 11/30 !', TODAY);
  assert.equal(p.title, 'Renew registration');
  assert.equal(p.deadline, '2026-11-30');
  assert.equal(p.importance, 1);
  const r = parseQuickAdd('Call dentist fri at 12:30pm @bh', TODAY);
  assert.equal(r.title, 'Call dentist');
  assert.equal(r.due_on, '2026-11-06');
  assert.equal(r.remind_at, '2026-11-06T12:30');
  assert.deepEqual(r.tags, ['business_hours']);
});

test('quick-add: fixed weekly on a weekday', () => {
  const p = parseQuickAdd('Trash out every wednesday', TODAY);
  assert.equal(p.title, 'Trash out');
  assert.equal(p.repeat, 'fixed');
  assert.equal(p.every_unit, 'week');
  assert.equal(p.due_on, '2026-11-04');
  assert.equal(p.show_from, '2026-11-04');
});

test('quick-add leaves plain words alone', () => {
  assert.deepEqual(parseQuickAdd('Call mom about the summer', TODAY), { tags: [], title: 'Call mom about the summer' });
});

test('flex chore: hidden until ideal, pressing after max', () => {
  const t = task({ repeat: 'flex', ideal_days: 7, max_days: 21, last_done: '2026-10-30' });
  assert.equal(t.show_from, '2026-11-06');
  let out = rank([t], now(10));
  assert.equal(out.next.length, 0);
  assert.equal(out.upcoming.length, 1);
  out = rank([task({ repeat: 'flex', ideal_days: 7, max_days: 21, last_done: '2026-10-10' })], now(10));
  assert.equal(out.next[0].pressing, true);
});

test('fixed completion advances past today and keeps lead days', () => {
  const t = completeTask(task({ repeat: 'fixed', every_n: 1, every_unit: 'week', due_on: '2026-10-20', show_from: '2026-10-18' }), TODAY);
  assert.equal(t.due_on, '2026-11-10');
  assert.equal(t.show_from, '2026-11-08');
  assert.equal(t.status, 'active');
});

test('one-off completion marks done', () => {
  assert.equal(completeTask(task({}), TODAY).status, 'done');
});

test('deadline beats everything', () => {
  const out = rank([
    task({ id: 1, title: 'chore', repeat: 'flex', ideal_days: 7, max_days: 14, last_done: '2026-10-01' }),
    task({ id: 2, title: 'bill', deadline: TODAY }),
  ], now(10));
  assert.equal(out.next[0].title, 'bill');
});

test('business-hours tasks wait for offices unless pressing', () => {
  const t = task({ tags: ['business_hours'] });
  assert.equal(rank([t], now(20)).notNow.length, 1);
  assert.equal(rank([t], now(12)).next.length, 1);
  assert.ok(scoreTask(t, now(12)).score > scoreTask(t, now(10)).score, 'lunch boost');
});

test('wants get a Friday boost', () => {
  const t = task({ importance: -1 });
  assert.ok(scoreTask(t, now(10, '2026-11-06', 5)).score > scoreTask(t, now(10)).score);
});

test('waiting, inbox and snoozed items stay out of next', () => {
  const out = rank([
    task({ id: 1, tags: ['waiting'] }),
    task({ id: 2, status: 'inbox' }),
    task({ id: 3, snooze_until: '2026-11-05' }),
  ], now(10));
  assert.equal(out.next.length, 0);
  assert.equal(out.waiting.length, 1);
  assert.equal(out.inboxCount, 1);
  assert.equal(out.upcoming[0].from, '2026-11-05');
});

test('timed snooze: Later today until then, back on the list after; overnight shows as tomorrow', () => {
  const t = task({ id: 4, title: 'call', snooze_until: `${TODAY}T15:30` });
  let out = rank([t], now(14));
  assert.equal(out.next.length, 0);
  assert.equal(out.later[0].opens, `${TODAY}T15:30`);
  assert.equal(out.later[0].why, 'snoozed until 3:30 PM');
  out = rank([t], { ...now(15), minute: 30 });
  assert.equal(out.next.length, 1);
  out = rank([task({ snooze_until: '2026-11-04T01:15' })], now(23));
  assert.equal(out.upcoming[0].from, '2026-11-04');
  // A date snooze for today has ended.
  assert.equal(rank([task({ snooze_until: TODAY })], now(10)).next.length, 1);
});

test('notes: links become tappable, text is escaped', async () => {
  const { notesHtml } = await import('../public/lib/links.js');
  assert.equal(notesHtml('See <b> https://x.test/a. Or [site](https://y.test)'),
    'See &lt;b&gt; <a href="https://x.test/a" target="_blank" rel="noopener">https://x.test/a</a>. Or <a href="https://y.test" target="_blank" rel="noopener">site</a>');
});

test('dependencies: waits while a blocker is open, then ranks normally', () => {
  const buy = task({ id: 1, title: 'Buy oil' });
  const oil = task({ id: 2, title: 'Oil shaver', repeat: 'flex', ideal_days: 30, max_days: 60, blocked_by: [1] });
  let out = rank([buy, oil], now(10));
  assert.deepEqual(out.next.map(t => t.id), [1]);
  assert.equal(out.blocked.length, 1);
  assert.equal(out.blocked[0].why, 'after “Buy oil”');
  assert.equal(out.pressing, 0);
  // Done, archived or missing blockers don't count.
  out = rank([{ ...buy, status: 'done' }, oil], now(10));
  assert.deepEqual(out.next.map(t => t.id), [2]);
  assert.equal(rank([oil], now(10)).next.length, 1);
  // An inbox blocker still blocks.
  assert.equal(rank([{ ...buy, status: 'inbox' }, oil], now(10)).blocked.length, 1);
});

test('#optional: never pressing, no overdue climb, deadline still counts, #opt alias', () => {
  const daily = task({ id: 1, title: 'Bugs', repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: '2026-10-20', tags: ['optional'] });
  const flex = task({ id: 2, title: 'Dust', repeat: 'flex', ideal_days: 1, max_days: 2, last_done: '2026-10-01', tags: ['optional'] });
  const oneOff = task({ id: 3, title: 'Old', due_on: '2026-10-01', tags: ['optional'] });
  const out = rank([daily, flex, oneOff], now(10));
  assert.equal(out.pressing, 0);
  for (const t of out.next) {
    assert.equal(t.pressing, false);
    assert.equal(t.score, 20);
    assert.equal(t.why, '');
  }
  const due = scoreTask(task({ due_on: '2026-10-01', deadline: TODAY, tags: ['optional'] }), now(10));
  assert.equal(due.pressing, true);
  assert.deepEqual(parseQuickAdd('Bugs daily #opt', TODAY).tags, ['optional']);
});

test('importance: Important chore outranks a Normal one; 7–14 climbs faster than 7–21', () => {
  // 2026-11-25 case: plants (7–21, important) vs desk (7–14), both last done 10 days ago.
  const day = { ...now(13), date: '2026-11-25', weekday: 3 };
  const plants = task({ id: 1, title: 'Have Robin water the plants', repeat: 'flex', ideal_days: 7, max_days: 21, last_done: '2026-11-15' });
  const desk = task({ id: 2, title: 'Clean up desk', repeat: 'flex', ideal_days: 7, max_days: 14, last_done: '2026-11-15' });
  assert.ok(scoreTask(desk, day).score > scoreTask(plants, day).score, 'closer to its max climbs higher');
  const out = rank([{ ...plants, importance: 1 }, desk], day);
  assert.equal(out.next[0].title, 'Have Robin water the plants');
  assert.match(out.next[0].why, /^important · /);
  // An Important chore makes the top a day after it shows up.
  const dayAfter = task({ ...plants, importance: 1, last_done: '2026-11-17' });
  assert.ok(scoreTask(dayAfter, day).score > scoreTask(desk, day).score);
});

test('importance: most important is pressing once ready, not before its date', () => {
  const t = task({ importance: 2 });
  assert.equal(scoreTask(t, now(10)).pressing, true);
  assert.equal(scoreTask(task({ importance: 2, due_on: '2026-11-10' }), now(10)).pressing, false);
  assert.equal(scoreTask(task({ importance: 2, tags: ['optional'] }), now(10)).pressing, false);
  assert.ok(scoreTask(t, now(10)).score > scoreTask(task({ importance: 1 }), now(10)).score);
  const d = scoreTask(task({ importance: 2, deadline: TODAY }), now(10));
  assert.match(d.why, /^deadline today · most important/);
});

test('overdue fixed repeats climb, faster when important', () => {
  const s = (over, importance = 0) => scoreTask(task({ repeat: 'fixed', every_n: 1, every_unit: 'month', due_on: addDays(TODAY, -over), importance }), now(10)).score;
  assert.ok(s(3) > s(0));
  assert.ok(s(3, 1) - s(0, 1) > s(3) - s(0));
});

test('ties break by importance before the title', () => {
  const a = task({ id: 1, title: 'A', importance: 0 }), b = task({ id: 2, title: 'B', importance: 0 });
  const out = rank([a, { ...b, importance: 1, created_at: undefined }, { ...a, id: 3, title: 'C', importance: 1 }], now(10));
  assert.deepEqual(out.next.map(t => t.title).slice(0, 2), ['B', 'C']);
});

test('quick-add: !! and quoted titles', () => {
  assert.equal(parseQuickAdd('Refill !!', TODAY).importance, 2);
  assert.equal(parseQuickAdd('Refill ! x', TODAY).importance, 1);
  const q = parseQuickAdd('“Watch Friday Night Lights” sat #low', TODAY);
  assert.deepEqual([q.title, q.due_on, q.tags], ['Watch Friday Night Lights', '2026-11-07', ['low_energy']]);
  assert.equal(parseQuickAdd('Fix "the 5m thing" 10m', TODAY).title, 'Fix the 5m thing');
  assert.equal(parseQuickAdd('Fix "the 5m thing" 10m', TODAY).minutes, 10);
});

test('most important #bh still waits for business hours unless a date makes it pressing', () => {
  const t = task({ importance: 2, tags: ['business_hours'] });
  assert.equal(rank([t], now(22)).notNow.length, 1);
  assert.equal(rank([t], now(12)).next[0].pressing, true);
  assert.equal(rank([task({ importance: 2, tags: ['business_hours'], deadline: TODAY })], now(22)).next.length, 1);
});

test('pressing #bh tasks wait in Not now on weekends', () => {
  const t = task({ tags: ['business_hours'], due_on: '2026-11-01', deadline: '2026-11-08' });
  const sat = rank([t], now(11, '2026-11-07', 6));
  assert.equal(sat.next.length, 0);
  assert.equal(sat.notNow.length, 1);
  assert.equal(sat.pressing, 0, 'no badge for it on the weekend');
  assert.equal(rank([t], now(11, '2026-11-08', 0)).notNow.length, 1);
  assert.equal(rank([t], now(20, '2026-11-06', 5)).next.length, 1, 'Friday evening still shows it');
  assert.equal(rank([t], now(10, '2026-11-09', 1)).next.length, 1, 'back Monday');
});

test('quick-add: highest importance wins; inch marks and empty quotes stay as typed', () => {
  assert.equal(parseQuickAdd('Do x ! !!', TODAY).importance, 2);
  assert.equal(parseQuickAdd('Do x !! !', TODAY).importance, 2);
  assert.equal(parseQuickAdd('Buy 2" pipe and 3" elbow', TODAY).title, 'Buy 2" pipe and 3" elbow');
  assert.equal(parseQuickAdd('Ask about "" tmr', TODAY).title, 'Ask about ""');
  assert.equal(parseQuickAdd("Robin's “Big Friday” plan", TODAY).title, "Robin's Big Friday plan");
});
