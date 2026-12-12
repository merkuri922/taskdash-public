import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapDay } from '../src/tasks.js';

const at = (date, hour, minute = 0) => ({ date, hour, minute });

test('tap day: plain tasks use the local date', () => {
  const t = { title: 'Brush teeth' };
  assert.equal(tapDay(t, at('2026-11-07', 0, 30)), '2026-11-07');
  assert.equal(tapDay(t, at('2026-11-07', 23, 59)), '2026-11-07');
});

test('tap day: a past-midnight window keeps its small hours on the evening it started', () => {
  const t = { window_start: '21:00', window_end: '01:00' };
  assert.equal(tapDay(t, at('2026-11-08', 0, 30)), '2026-11-07');
  assert.equal(tapDay(t, at('2026-11-01', 0, 59)), '2026-10-31');
  assert.equal(tapDay(t, at('2026-11-08', 1, 0)), '2026-11-08');
  assert.equal(tapDay(t, at('2026-11-07', 22, 0)), '2026-11-07');
});

test('tap day: a same-day window changes nothing', () => {
  const t = { window_start: '09:00', window_end: '20:00' };
  assert.equal(tapDay(t, at('2026-11-07', 0, 30)), '2026-11-07');
});
