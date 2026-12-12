import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySchedule } from '../public/lib/schedule.js';
import { rank } from '../public/lib/rank.js';
import { shortTitle } from '../public/lib/shopping.js';

const TODAY = '2026-11-03'; // a Tuesday
const now = { date: TODAY, hour: 10, minute: 0, weekday: 2 };
const task = o => applySchedule({ status: 'active', tags: [], importance: 0, repeat: 'none', created_at: `${TODAY}T00:00:00Z`, ...o });
const shop = o => task({ tags: ['shopping'], ...o });

test('one shopping item shows as itself', () => {
  const d = rank([shop({ id: 1, title: 'Oil' }), task({ id: 2, title: 'Mop' })], now);
  assert.deepEqual(d.next.map(t => t.id).sort(), [1, 2]);
});

test('two or more fold into one group, ranked where the top item was', () => {
  const d = rank([
    task({ id: 1, title: 'Bill', due_on: '2026-11-01' }), // pressing: ranks first
    shop({ id: 2, title: 'Shorts' }),
    shop({ id: 3, title: 'Speaker', deadline: '2026-11-04' }), // deadline in 1 day: beats the bill
    task({ id: 4, title: 'Read' }),
  ], now);
  const ids = d.next.map(t => t.id);
  assert.deepEqual(ids, ['shopping', 1, 4]);
  const g = d.next[0];
  assert.equal(g.title, 'Shopping');
  assert.deepEqual(g.items.map(t => t.id), [3, 2]);
  assert.equal(g.pressing, true);
  assert.match(g.why, /^Speaker: deadline in 1 day/);
  assert.equal(d.pressing, 2); // badge still counts the items, not the group
});

test('only ready items are grouped; snoozed or waiting ones stay where they are', () => {
  const d = rank([
    shop({ id: 1, title: 'A' }),
    shop({ id: 2, title: 'B', snooze_until: '2026-11-05' }),
    shop({ id: 3, title: 'C', tags: ['shopping', 'waiting'] }),
  ], now);
  assert.deepEqual(d.next.map(t => t.id), [1]);
  assert.equal(d.upcoming[0].id, 2);
  assert.equal(d.waiting[0].id, 3);
});

test('card summary drops "buy" and "new"', () => {
  assert.equal(shortTitle('Buy new shower speaker'), 'shower speaker');
  assert.equal(shortTitle('Buy full-zip sweatshirts'), 'full-zip sweatshirts');
  assert.equal(shortTitle('New sneakers'), 'sneakers');
  assert.equal(shortTitle('Light machine oil'), 'light machine oil');
  assert.equal(shortTitle('JC Penney returns'), 'JC Penney returns');
  assert.equal(shortTitle('Buyers guide'), 'buyers guide'); // only the whole word
  assert.equal(shortTitle('Buy'), 'buy'); // nothing left to strip to
});
