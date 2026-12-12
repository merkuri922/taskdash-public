// public/leftovers-help.html is the spec: every "You type" example must parse the way the page says,
// and every date on its Dates table must mean what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLeftover, pastDate, ageText, mealCard, throwOutTitle, isOld } from '../public/lib/leftovers.js';

const TODAY = '2026-11-08'; // a Sunday
const html = readFileSync(new URL('../public/leftovers-help.html', import.meta.url), 'utf8');

function codes(headerCell) {
  const out = [];
  for (const table of html.match(/<table>[\s\S]*?<\/table>/g)) {
    if (!table.includes(`<th>${headerCell}</th>`)) continue;
    for (const row of table.match(/<tr><td>[\s\S]*?<\/tr>/g) || []) {
      const cell = row.match(/<td>[\s\S]*?<\/td>/)[0];
      for (const [, code] of cell.matchAll(/<code>([\s\S]*?)<\/code>/g)) out.push(code);
    }
  }
  return out;
}

const EXPECT = {
  Chili: { name: 'Chili', made_on: TODAY },
  'Hot dogs fri': { name: 'Hot dogs', made_on: '2026-11-06' },
  'Hot dogs from Friday': { name: 'Hot dogs', made_on: '2026-11-06' },
  'Pasta last night': { name: 'Pasta', made_on: '2026-11-07' },
  'Rice 3 days ago': { name: 'Rice', made_on: '2026-11-05' },
  'Soup 11/5': { name: 'Soup', made_on: '2026-11-05' },
};

test('every "You type" example on the leftovers help page parses as the page says', () => {
  const found = codes('You type');
  assert.ok(found.length >= 5);
  for (const ex of found) {
    assert.ok(EXPECT[ex], `leftovers-help.html example "${ex}" has no expected result in test/leftovers.test.js`);
    assert.deepEqual(parseLeftover(ex, TODAY), EXPECT[ex], ex);
  }
});

const DATES = {
  today: TODAY, tonight: TODAY, yesterday: '2026-11-07', yest: '2026-11-07', 'last night': '2026-11-07',
  fri: '2026-11-06', friday: '2026-11-06', 'last fri': '2026-11-06',
  '2 days ago': '2026-11-06', 'a week ago': '2026-11-01',
  '11/5': '2026-11-05', 'nov 5': '2026-11-05', '5 nov': '2026-11-05',
};

test('every date on the Dates table means what it says', () => {
  const found = codes('Type');
  assert.ok(found.length >= 10);
  for (const d of found) {
    assert.ok(d in DATES, `leftovers-help.html date "${d}" has no expected result`);
    assert.equal(pastDate(d, TODAY), DATES[d], d);
    assert.deepEqual(parseLeftover(`Stew ${d}`, TODAY), { name: 'Stew', made_on: DATES[d] }, `Stew ${d}`);
  }
});

test('other rules on the leftovers help page', () => {
  const p = s => parseLeftover(s, TODAY);
  assert.equal(p('Lasagna sun').made_on, TODAY, 'on that weekday, it means today');
  assert.equal(p('Lasagna sat').made_on, '2026-11-07');
  assert.equal(pastDate('12/30', '2027-01-10'), '2026-12-30', 'no year: the most recent one');
  assert.equal(pastDate('11/20', TODAY), '2025-11-20');
  assert.deepEqual(p('Hot dogs on fri'), p('Hot dogs fri'));
  assert.deepEqual(p('Friday night pizza'), { name: 'Friday night pizza', made_on: TODAY }, 'a date has to be at the end');
  assert.deepEqual(p('hot dogs'), { name: 'Hot dogs', made_on: TODAY });
  assert.equal(p('fri').name, '', 'just a date: no name');
  assert.equal(pastDate('11/30/26', TODAY), null, 'never in the future');
});

test('ages', () => {
  assert.equal(ageText(TODAY, TODAY), 'added today');
  assert.equal(ageText('2026-11-07', TODAY), '1 day old (Sat)');
  assert.equal(ageText('2026-11-03', TODAY), '5 days old (Tue)');
  assert.equal(isOld('2026-11-01', TODAY), false);
  assert.equal(isOld('2026-10-31', TODAY), true, '8 days old');
  assert.equal(throwOutTitle('Chicken tacos', '2026-10-31', TODAY), 'Throw out chicken tacos (8 days old)');
  assert.equal(throwOutTitle('BBQ ribs', '2026-10-31', TODAY), 'Throw out BBQ ribs (8 days old)');
});

test('lunch and dinner cards', () => {
  const at = (hour, date = TODAY) => ({ date, hour, minute: 0 });
  const fridge = [{ id: 2, name: 'Soup', made_on: '2026-11-07' }, { id: 1, name: 'Chicken tacos', made_on: '2026-11-03' }];
  assert.deepEqual(mealCard(fridge, at(11)), { kind: 'lunch', title: 'Chicken tacos', meta: '5 days old (Tue) · +1 more', count: 2 });
  assert.equal(mealCard([fridge[1]], at(13)).meta, '5 days old (Tue)');
  assert.deepEqual(mealCard([], at(12)), { kind: 'lunch', title: 'No leftovers', meta: '', count: 0 });
  assert.equal(mealCard(fridge, at(10)), null);
  assert.equal(mealCard(fridge, at(14)), null);
  assert.equal(mealCard(fridge, at(12), { lunch: TODAY }), null, 'dismissed today');
  assert.equal(mealCard(fridge, at(12), { lunch: '2026-11-07' }).kind, 'lunch', 'dismissed yesterday');
  assert.equal(mealCard(fridge, at(17)).kind, 'dinner');
  assert.equal(mealCard([], at(18)).kind, 'dinner');
  assert.equal(mealCard(fridge, at(19)), null);
  assert.equal(mealCard(fridge, at(18), { dinner: TODAY }), null);
});
