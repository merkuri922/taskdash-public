import test from 'node:test';
import assert from 'node:assert/strict';
import { daysUntilChristmas, countdownText, signTitle, signWanted } from '../public/lib/countdown.js';
import { localNow } from '../public/lib/dates.js';

test('days until Christmas round up (calendar days)', () => {
  assert.equal(daysUntilChristmas('2026-12-24'), 1);
  assert.equal(daysUntilChristmas('2026-12-23'), 2);
  assert.equal(daysUntilChristmas('2026-11-22'), 33);
  assert.equal(daysUntilChristmas('2026-12-25'), 0);
  assert.equal(daysUntilChristmas('2026-12-26'), -1);
  assert.equal(daysUntilChristmas('2028-02-29'), 300); // leap year
});

test('home line text', () => {
  assert.equal(countdownText(1), '1 day until Christmas');
  assert.equal(countdownText(27), '27 days until Christmas');
});

test('the sign is for tomorrow: days left minus one, down to 0 on Christmas Eve', () => {
  assert.equal(signTitle(daysUntilChristmas('2026-11-28')), 'Change the sign to 26 days');
  assert.equal(signTitle(daysUntilChristmas('2026-12-22')), 'Change the sign to 2 days');
  assert.equal(signTitle(daysUntilChristmas('2026-12-23')), 'Change the sign to 1 day');
  assert.equal(signTitle(daysUntilChristmas('2026-12-24')), 'Change the sign to 0 days');
});

test('the item is wanted only while on and before Christmas', () => {
  assert.equal(signWanted(true, daysUntilChristmas('2026-12-24')), true);
  assert.equal(signWanted(true, daysUntilChristmas('2026-12-25')), false);
  assert.equal(signWanted(true, daysUntilChristmas('2026-12-30')), false);
  assert.equal(signWanted(false, 20), false);
});

test('the day turns over at local midnight in New York', () => {
  // 11:30 PM Dec 23 EST is 04:30 UTC Dec 24: still Dec 23 locally, so the sign says 1 day.
  const n = localNow('America/New_York', new Date('2026-12-24T04:30:00Z'));
  assert.equal(signTitle(daysUntilChristmas(n.date)), 'Change the sign to 1 day');
});
