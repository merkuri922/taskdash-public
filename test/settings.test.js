import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSettings, partnerLabel, partnerAliases } from '../public/lib/settings.js';
import { parseQuickAdd } from '../public/lib/parse.js';
import { withSettings, saveSettings } from '../src/settings.js';

const TODAY = '2026-11-03';

test('cleanSettings trims, keeps only known keys, and blank clears', () => {
  assert.deepEqual(cleanSettings({ owner_name: '  Alex ', partner_name: '', other: 'x' }), { owner_name: 'Alex', partner_name: '' });
  assert.deepEqual(cleanSettings({ time_zone: 'Europe/London', maybe_list_url: 'https://example.com/list' }),
    { time_zone: 'Europe/London', maybe_list_url: 'https://example.com/list' });
});

test('cleanSettings refuses a bad link, time zone or long name', () => {
  assert.throws(() => cleanSettings({ maybe_list_url: 'example.com' }), /https/);
  assert.throws(() => cleanSettings({ time_zone: 'Mars/Olympus' }), /time zone/);
  assert.throws(() => cleanSettings({ owner_name: 'x'.repeat(41) }), /40/);
});

test('the partner tag is named and typed by the partner name', () => {
  assert.equal(partnerLabel({}), 'Ask partner');
  assert.equal(partnerLabel({ partner_name: 'Sam' }), 'Ask Sam');
  assert.deepEqual(partnerAliases({ partner_name: 'Sam' }), { sam: 'ask_partner', asksam: 'ask_partner' });
  assert.deepEqual(parseQuickAdd('Weekend plans #partner', TODAY).tags, ['ask_partner']);
  assert.deepEqual(parseQuickAdd('Weekend plans #sam', TODAY, { partner_name: 'Sam' }).tags, ['ask_partner']);
  assert.deepEqual(parseQuickAdd('Weekend plans #sam', TODAY).tags, ['sam']); // no name set: just an unknown tag
});

// A fake D1 with just the kv table.
const fakeEnv = (tz = 'America/New_York') => {
  const kv = new Map();
  const DB = { prepare: sql => ({ bind: (...a) => ({
    first: async () => (kv.has(a[0]) ? { value: kv.get(a[0]) } : null),
    run: async () => { if (/INSERT INTO kv/.test(sql)) kv.set(a[0], a[1]); },
  }) }) };
  return { DB, TZ: tz };
};

test('withSettings attaches the settings and the saved time zone, falling back to wrangler TZ', async () => {
  const env = fakeEnv();
  let e = await withSettings(env);
  assert.equal(e.TZ, 'America/New_York');
  assert.equal(e.SETTINGS.partner_name, '');
  await saveSettings(env, { time_zone: 'Europe/London', partner_name: 'Sam' });
  e = await withSettings(env);
  assert.equal(e.TZ, 'Europe/London');
  assert.equal(e.TZ_DEFAULT, 'America/New_York');
  assert.equal(e.SETTINGS.partner_name, 'Sam');
  assert.equal(env.TZ, 'America/New_York'); // the real env is left alone
  await saveSettings(env, { time_zone: '' });
  assert.equal((await withSettings(env)).TZ, 'America/New_York');
  await assert.rejects(saveSettings(env, { time_zone: 'Nowhere' }), e => e.status === 400);
});
