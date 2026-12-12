// The quick-add help page (public/help.html) is the spec. Every example on it must parse the way it says.
// A new example on the page fails this test until its expected result is added below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseQuickAdd } from '../public/lib/parse.js';

const TODAY = '2026-11-03'; // a Tuesday
const html = readFileSync(new URL('../public/help.html', import.meta.url), 'utf8');
const unescape = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Examples: the last cell of three-column rows ("Example") and the first cell of the "You type" table.
function examples() {
  const out = new Set();
  for (const table of html.match(/<table>[\s\S]*?<\/table>/g)) {
    const youType = /<th>You type<\/th>/.test(table);
    const hasExample = /<th>Example<\/th>/.test(table);
    if (!youType && !hasExample) continue;
    for (const row of table.match(/<tr><td>[\s\S]*?<\/tr>/g) || []) {
      const cells = row.match(/<td>[\s\S]*?<\/td>/g);
      const cell = youType ? cells[0] : cells[cells.length - 1];
      for (const [, code] of cell.matchAll(/<code>([\s\S]*?)<\/code>/g)) out.add(unescape(code));
    }
  }
  return [...out];
}

// Expected fields per example (only the fields listed are checked; `title` always is).
const R = { repeat: undefined }; // one-off
const EXPECT = {
  'Call dentist fri': { ...R, title: 'Call dentist', due_on: '2026-11-06' },
  'Renew tags by 11/30': { ...R, title: 'Renew tags', deadline: '2026-11-30' },
  'Submit car registration due 11/15': { ...R, title: 'Submit car registration', deadline: '2026-11-15' },
  'Sort photos after dec 1': { ...R, title: 'Sort photos', show_from: '2026-12-01' },
  'Call dentist fri at 12:30pm': { ...R, title: 'Call dentist', due_on: '2026-11-06', remind_at: '2026-11-06T12:30' },
  'Vacuum office 9am-8pm': { ...R, title: 'Vacuum office', window_start: '09:00', window_end: '20:00', remind_at: undefined },
  'Pay rent every month': { title: 'Pay rent', repeat: 'fixed', every_n: 1, every_unit: 'month', due_on: TODAY },
  'Take vitamins daily': { title: 'Take vitamins', repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: TODAY },
  'Change filter every 3 months': { title: 'Change filter', repeat: 'fixed', every_n: 3, every_unit: 'month' },
  'Trash out every wednesday': { title: 'Trash out', repeat: 'fixed', every_unit: 'week', due_on: '2026-11-04' },
  'Gym every mon, wed and fri': { title: 'Gym', repeat: 'fixed', on_days: '135', due_on: '2026-11-04' },
  'Water plants every 7-21 days': { title: 'Water plants', repeat: 'flex', ideal_days: 7, max_days: 21 },
  'Turn down heat every day 9-11pm': { title: 'Turn down heat', repeat: 'fixed', every_unit: 'day', window_start: '21:00', window_end: '23:00', remind_at: `${TODAY}T21:00` },
  'Pick out clothes every sun-thu 8-10pm': { title: 'Pick out clothes', repeat: 'fixed', on_days: '01234', window_start: '20:00', due_on: TODAY },
  'Vacuum office every 7-21 days 9am-8pm': { title: 'Vacuum office', repeat: 'flex', window_start: '09:00', window_end: '20:00', remind_at: undefined },
  'Return library books 10am-6pm': { ...R, title: 'Return library books', window_start: '10:00', window_end: '18:00' },
  'Call the school fri 3-5pm': { ...R, title: 'Call the school', due_on: '2026-11-06', window_start: '15:00', window_end: '17:00' },
  'Renew tags by 11/30 !': { ...R, title: 'Renew tags', deadline: '2026-11-30', importance: 1 },
  'Sort photos #fun': { title: 'Sort photos', importance: -1, tags: [] },
  'Water plants 5m': { title: 'Water plants', minutes: 5 },
  'Fold laundry #low': { title: 'Fold laundry', tags: ['low_energy'] },
  'Call dentist #bh': { title: 'Call dentist', tags: ['business_hours'] },
  'Go over letter with Robin #evening': { title: 'Go over letter with Robin', tags: ['evening'] },
  'Wrap presents #alone': { title: 'Wrap presents', tags: ['alone_time'] },
  'Refund from airline #waiting': { title: 'Refund from airline', tags: ['waiting'] },
  'Weekend plans #partner': { title: 'Weekend plans', tags: ['ask_partner'] },
  'Plan trip #claude': { title: 'Plan trip', tags: ['claude'] },
  'Buy batteries #shop': { title: 'Buy batteries', tags: ['shopping'] },
  'Ask insurance about the claim #call': { title: 'Ask insurance about the claim', tags: ['call'] },
  'Work on side project daily #fun #optional': { title: 'Work on side project', repeat: 'fixed', every_unit: 'day', importance: -1, tags: ['optional'] },
  'Call dentist fri at 12:30pm #bh 10m': { ...R, title: 'Call dentist', due_on: '2026-11-06', remind_at: '2026-11-06T12:30', tags: ['business_hours'], minutes: 10 },
  'Charge watch daily 9-11pm': { title: 'Charge watch', repeat: 'fixed', every_unit: 'day', window_start: '21:00', window_end: '23:00' },
  'Gym every mon, wed and fri from 6:30 to 8am': { title: 'Gym', repeat: 'fixed', on_days: '135', window_start: '06:30', window_end: '08:00' },
  'Sort photos after dec 1 !fun': { ...R, title: 'Sort photos', show_from: '2026-12-01', importance: -1 },
  // Most important, and quotes keep words in the title.
  'Refill prescription !!': { ...R, title: 'Refill prescription', importance: 2 },
  '"Plan Friday fun night" tmr': { ...R, title: 'Plan Friday fun night', due_on: '2026-11-04', importance: undefined },
  'Read "Daily Stoic" #low': { ...R, title: 'Read Daily Stoic', tags: ['low_energy'], repeat: undefined },
};

test('every help-page example parses as the page says', () => {
  const found = examples();
  assert.ok(found.length > 20, 'examples extracted from help.html');
  for (const ex of found) {
    const want = EXPECT[ex];
    assert.ok(want, `help.html example "${ex}" has no expected result in test/help.test.js`);
    const got = parseQuickAdd(ex, TODAY);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `"${ex}": ${k}`);
  }
});

test('other rules on the help page', () => {
  const p = s => parseQuickAdd(s, TODAY);
  assert.deepEqual([p('Meet 2-3 people').title, p('Meet 2-3 people').window_start], ['Meet 2-3 people', undefined]);
  assert.equal(p('x 11-1pm').window_start, '11:00');
  assert.deepEqual([p('x 10pm-1am').window_start, p('x 10pm-1am').window_end], ['22:00', '01:00']);
  assert.equal(p('Lunch with Sam on mon, wed and fri').repeat, undefined); // only "every" repeats
  assert.equal(p('Stretch weekly').every_unit, 'week');
  assert.equal(p('Taxes yearly').every_unit, 'year');
  assert.equal(p('Plan party #want').importance, -1);
  assert.equal(p('Plan @fun').importance, -1);
  assert.deepEqual(p('Pay bills #funds').tags, ['funds']); // only the whole word
  assert.equal(p('Call tomorrow').due_on, '2026-11-04');
  assert.equal(p('Call in 2 weeks').due_on, '2026-11-17');
  assert.equal(p('Call next fri').due_on, '2026-11-06');
  assert.equal(p('Renew by 11/30/27').deadline, '2027-11-30');
  assert.equal(p('Renew by 30 nov').deadline, '2026-11-30');
  assert.equal(p('Call at 15:30').remind_at, `${TODAY}T15:30`);
  assert.equal(p('x between 9 and 11pm').window_start, '21:00');
});

test('#phone is the same tag as #call', () => {
  assert.deepEqual(parseQuickAdd('Dentist #phone', TODAY).tags, ['call']);
});
