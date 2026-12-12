import test from 'node:test';
import assert from 'node:assert/strict';
import { money, owedOn, periodsOwed, withOwed } from '../public/lib/accrue.js';
import { completeTask } from '../public/lib/schedule.js';

// Robin's allowance: $5 every Sunday, kept on the list until given.
const allowance = (o = {}) => ({ id: 134, title: 'Give Robin her allowance', repeat: 'fixed', every_n: 1, every_unit: 'week',
  on_days: '0', due_on: '2026-12-06', show_from: '2026-12-06', last_done: '2026-11-29', accrue: 5, ...o });

test('nothing owed before the first unpaid Sunday', () => {
  assert.equal(periodsOwed(allowance(), '2026-12-05'), 0);
  assert.equal(owedOn(allowance(), '2026-12-05'), 0);
  assert.equal(withOwed(allowance(), '2026-12-05').title, 'Give Robin her allowance');
});

test('adds up from midnight each Sunday', () => {
  assert.equal(owedOn(allowance(), '2026-12-06'), 5); // Sunday morning, before the routine opens
  assert.equal(owedOn(allowance(), '2026-12-09'), 5); // missed: still $5 midweek
  assert.equal(owedOn(allowance(), '2026-12-13'), 10);
  assert.equal(owedOn(allowance(), '2026-12-20'), 15);
});

test('shown with the amount and how it adds up', () => {
  const one = withOwed(allowance(), '2026-12-06');
  assert.equal(one.title, 'Give Robin her allowance: $5');
  assert.equal(one.owed, 5);
  assert.equal(one.owed_note, 'last given Nov 29');
  const two = withOwed(allowance(), '2026-12-13');
  assert.equal(two.title, 'Give Robin her allowance: $10');
  assert.equal(two.owed_note, '2 weeks owed · last given Nov 29');
  const part = withOwed(allowance({ paid_part: 3, last_done: '2026-12-08' }), '2026-12-13');
  assert.equal(part.title, 'Give Robin her allowance: $7');
  assert.equal(part.owed_note, '2 weeks owed · $3 already given · last given Dec 8');
});

test('part payments come off; cents are kept', () => {
  assert.equal(owedOn(allowance({ paid_part: 2.5 }), '2026-12-06'), 2.5);
  assert.equal(money(2.5), '$2.50');
  assert.equal(money(10), '$10');
  assert.equal(owedOn(allowance({ paid_part: 9 }), '2026-12-06'), 0); // overpaid never goes negative
});

test('ticking off pays everything owed, so the next Sunday starts at $5 again', () => {
  const missed = completeTask(allowance(), '2026-12-13'); // two Sundays owed, paid on the second
  assert.equal(missed.due_on, '2026-12-20');
  assert.equal(owedOn(missed, '2026-12-19'), 0);
  assert.equal(owedOn(missed, '2026-12-20'), 5);
  const midweek = completeTask(allowance(), '2026-12-09'); // paid on Wednesday
  assert.equal(midweek.due_on, '2026-12-13');
  assert.equal(owedOn(midweek, '2026-12-13'), 5);
});

test('only fixed repeats with an amount add up', () => {
  assert.equal(periodsOwed(allowance({ accrue: null }), '2026-12-13'), 0);
  assert.equal(periodsOwed(allowance({ repeat: 'flex' }), '2026-12-13'), 0);
  const t = { title: 'Pay rent', repeat: 'fixed', every_n: 2, every_unit: 'week', due_on: '2026-12-01', accrue: 100 };
  assert.equal(withOwed(t, '2026-12-15').owed_note, '2 times owed');
});
