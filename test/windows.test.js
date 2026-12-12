import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickAdd, parseDays } from '../public/lib/parse.js';
import { applySchedule, completeTask, rollWindow, nextOccurrence } from '../public/lib/schedule.js';
import { rank } from '../public/lib/rank.js';
import { fmtWindow } from '../public/lib/dates.js';
import { reminderMessage } from '../src/push.js';

const TODAY = '2026-11-03'; // a Tuesday
const at = (hour, minute = 0, date = TODAY, weekday = 2) => ({ date, hour, minute, weekday });
const heat = o => applySchedule({ id: 1, title: 'Turn down heat', status: 'active', tags: [], importance: 0, repeat: 'fixed',
  every_n: 1, every_unit: 'day', due_on: TODAY, window_start: '21:00', window_end: '23:00', created_at: `${TODAY}T00:00:00Z`, ...o });

test('quick-add: windows and weekday sets', () => {
  const p = parseQuickAdd('Turn down heat daily 9-11pm', TODAY);
  assert.equal(p.title, 'Turn down heat');
  assert.deepEqual([p.repeat, p.every_unit, p.window_start, p.window_end, p.remind_at], ['fixed', 'day', '21:00', '23:00', `${TODAY}T21:00`]);
  const c = parseQuickAdd('Pick out clothes every sun-thu 8-10pm #low', TODAY);
  assert.deepEqual([c.title, c.on_days, c.window_start, c.due_on], ['Pick out clothes', '01234', '20:00', TODAY]);
  assert.deepEqual(parseQuickAdd('Gym every mon, wed and fri from 6:30 to 8am', TODAY).on_days, '135');
  assert.equal(parseQuickAdd('Gym every mon, wed and fri from 6:30 to 8am', TODAY).due_on, '2026-11-04');
  assert.deepEqual([parseQuickAdd('x between 9 and 11pm', TODAY).window_start, parseQuickAdd('x 11-1pm', TODAY).window_start,
    parseQuickAdd('x 11-1am', TODAY).window_start], ['21:00', '11:00', '23:00']);
  assert.equal(parseQuickAdd('Meet 2-3 people', TODAY).title, 'Meet 2-3 people'); // no am/pm: not a window
  assert.equal(parseQuickAdd('Read 30m every weekend', TODAY).on_days, '06');
  assert.equal(parseDays('weekdays'), '12345');
  assert.equal(parseDays('fri-mon'), '0156');
});

test('weekday sets: next occurrence', () => {
  const t = { on_days: '01234' };
  assert.equal(nextOccurrence(t, '2026-11-05'), '2026-11-08'); // Thu -> Sun
  assert.equal(applySchedule({ repeat: 'fixed', on_days: '6', due_on: TODAY }).due_on, '2026-11-07');
});

test('window task: later today, open, lapsed', () => {
  const t = heat();
  let d = rank([t], at(19));
  assert.equal(d.next.length, 0);
  assert.equal(d.later.length, 1);
  assert.equal(d.later[0].why, '9–11 PM');
  d = rank([t], at(21, 30));
  assert.equal(d.next[0].id, 1);
  assert.equal(d.next[0].why, 'until 11 PM');
  assert.ok(d.next[0].pressing);
  d = rank([t], at(23, 5));
  assert.equal(d.next.length + d.later.length + d.upcoming.length, 0);
});

test('window task: lapses to the next occurrence without being ticked off', () => {
  const t = heat();
  assert.equal(rollWindow(t, `${TODAY}T22:59`), false);
  assert.equal(rollWindow(t, `${TODAY}T23:00`), true);
  assert.deepEqual([t.due_on, t.show_from, t.remind_at], ['2026-11-04', '2026-11-04', '2026-11-04T21:00']);
  const days = heat({ on_days: '01234', due_on: '2026-11-05' }); // Thu
  rollWindow(days, '2026-11-06T08:00');
  assert.equal(days.due_on, '2026-11-08'); // skips Fri/Sat
  const old = heat({ due_on: '2026-10-01' }); // long gap: jumps straight to today's
  rollWindow(old, `${TODAY}T12:00`);
  assert.equal(old.due_on, TODAY);
});

test('window past midnight', () => {
  const t = heat({ window_start: '23:00', window_end: '01:00' });
  assert.equal(rank([t], at(0, 30, '2026-11-04', 3)).next.length, 1);
  assert.equal(rollWindow(t, '2026-11-04T00:59'), false);
  assert.equal(rollWindow(t, '2026-11-04T01:00'), true);
  assert.equal(t.due_on, '2026-11-04');
});

test('window task: ticking off early or late counts for the current occurrence', () => {
  const early = completeTask(heat(), TODAY);
  assert.deepEqual([early.due_on, early.remind_at, early.status], ['2026-11-04', '2026-11-04T21:00', 'active']);
  const night = completeTask(heat({ window_start: '23:00', window_end: '01:00' }), '2026-11-04'); // at 00:30
  assert.equal(night.due_on, '2026-11-04');
});

test('reminders: windows opening together share one notification', () => {
  const now = `${TODAY}T21:00`;
  const end = `${TODAY}T23:00`;
  const one = reminderMessage([{ id: 1, title: 'Charge watch', end }], 'window-x', now, new Date(0));
  assert.deepEqual([one.title, one.body, one.tag, one.expires], ['Charge watch', 'Until 11 PM', 'task-1', 2 * 3600000]);
  const many = reminderMessage([{ id: 1, title: 'Turn down heat', end }, { id: 2, title: 'Charge watch', end }], 'window-x', now, new Date(0));
  assert.deepEqual([many.title, many.body, many.id], ['Now · until 11 pm', 'Turn down heat · Charge watch', undefined]);
  assert.equal(fmtWindow('20:30', '22:00'), '8:30–10 PM');
  assert.equal(fmtWindow('11:00', '13:00'), '11 AM–1 PM');
});

const vacuum = o => applySchedule({ id: 3, title: 'Vacuum office floor', status: 'active', tags: [], importance: 0, repeat: 'flex',
  ideal_days: 7, max_days: 21, last_done: '2026-10-20', window_start: '09:00', window_end: '20:00', created_at: `${TODAY}T00:00:00Z`, ...o });

test('doable hours: later today, open, waits for tomorrow, never lapses', () => {
  const t = vacuum();
  let d = rank([t], at(7));
  assert.deepEqual([d.next.length, d.later.length, d.later[0].why], [0, 1, '9 AM–8 PM']);
  d = rank([t], at(14));
  assert.equal(d.next[0].id, 3);
  assert.match(d.next[0].why, /until 8 PM/);
  d = rank([t], at(20, 30));
  assert.deepEqual([d.next.length, d.later.length, d.upcoming[0].from, d.upcoming[0].why], [0, 0, '2026-11-04', 'from 9 AM']);
  assert.equal(rollWindow(t, `${TODAY}T21:00`), false); // not a routine: nothing moves
  const done = completeTask(vacuum(), TODAY);
  assert.deepEqual([done.last_done, done.window_start, done.status], [TODAY, '09:00', 'active']);
  const once = completeTask(vacuum({ repeat: 'none' }), TODAY);
  assert.equal(once.status, 'done');
});

test('doable hours past midnight', () => {
  const t = vacuum({ repeat: 'none', window_start: '22:00', window_end: '02:00' });
  assert.equal(rank([t], at(1)).next.length, 1); // yesterday's hours still open
  assert.equal(rank([t], at(3)).later.length, 1);
  assert.equal(rank([t], at(23)).next.length, 1);
});

test('quick-add: doable hours vs routines', () => {
  const v = parseQuickAdd('Vacuum office floor every 7-21 days 9am-8pm', TODAY);
  assert.deepEqual([v.repeat, v.window_start, v.window_end, v.remind_at], ['flex', '09:00', '20:00', undefined]);
  const o = parseQuickAdd('Call the school fri 3-5pm', TODAY);
  assert.deepEqual([o.repeat, o.due_on, o.window_start, o.remind_at], [undefined, '2026-11-06', '15:00', undefined]);
  assert.equal(parseQuickAdd('Turn down heat 9-11pm', TODAY).repeat, undefined); // no repeat: doable hours
});

test('badge counts pressing tasks, not open window routines', () => {
  const chore = applySchedule({ id: 2, title: 'Mop', status: 'active', tags: [], importance: 0, repeat: 'flex',
    ideal_days: 7, max_days: 21, last_done: '2026-10-01', created_at: `${TODAY}T00:00:00Z` });
  const calm = applySchedule({ id: 3, title: 'Read', status: 'active', tags: [], importance: 0, repeat: 'none', created_at: `${TODAY}T00:00:00Z` });
  const due = { ...calm, id: 4, title: 'Call', due_on: TODAY };
  const d = rank([heat(), chore, calm, due], at(21, 30));
  assert.ok(d.next.find(t => t.id === 1).pressing); // window open: pressing in the list...
  assert.equal(d.pressing, 2); // ...but only the overdue chore and the due task count
});
