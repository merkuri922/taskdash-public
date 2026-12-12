import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPECIES } from '../public/critters/art.js';
import { rewardFor, progress, levelSize, CAP, MAX_LEVEL, TOTAL, isCall, STAGES } from '../public/lib/xp.js';
import { spriteSvg } from '../public/lib/sprite.js';

const TODAY = '2026-11-03';
const task = o => ({ id: 1, title: 'Tidy shelf', tags: [], importance: 0, repeat: 'none', created_at: `${TODAY}T12:00:00Z`, ...o });

test('every sprite is 16×16 and every letter has a color in both palettes', () => {
  assert.ok(SPECIES.length >= 3);
  for (const sp of SPECIES) {
    for (const stage of STAGES.map(s => s[1])) {
      const rows = sp.sprites[stage];
      assert.ok(rows, `${sp.id} has a ${stage} sprite`);
      assert.equal(rows.length, 16, `${sp.id} ${stage} rows`);
      rows.forEach((r, i) => assert.equal(r.length, 16, `${sp.id} ${stage} row ${i}: "${r}"`));
      for (const ch of new Set(rows.join('').replace(/\./g, ''))) {
        for (const v of ['normal', 'rare']) assert.ok(sp.palettes[v][ch], `${sp.id} ${v} palette has '${ch}' (${stage})`);
      }
    }
  }
  assert.match(spriteSvg(SPECIES[0].id, 'rare', 7), /^<svg .*<rect /);
});

test('level curve: hatches in a couple of days, whole critter about 3 months', () => {
  assert.equal(levelSize(1), 80);
  assert.ok(CAP < levelSize(1), 'one task can never skip a level');
  assert.ok(TOTAL > 3500 && TOTAL < 4500, `total ${TOTAL}`);
  assert.deepEqual(progress(0), { level: 0, into: 0, need: 80, stage: 'egg', grown: false });
  assert.equal(progress(79).level, 0);
  assert.equal(progress(80).stage, 'baby');
  assert.equal(progress(80 + 92).level, 2);
  assert.equal(progress(TOTAL - 1).level, MAX_LEVEL - 1);
  assert.equal(progress(TOTAL).grown, true);
});

test('rewards: plain task, length, importance', () => {
  assert.deepEqual(rewardFor(task(), TODAY), { xp: 10, why: '' });
  assert.equal(rewardFor(task({ minutes: 30 }), TODAY).xp, 16);
  assert.equal(rewardFor(task({ minutes: 300 }), TODAY).xp, 25); // length bonus tops out at +15
  assert.equal(rewardFor(task({ importance: 1 }), TODAY).xp, 15);
});

test('rewards: everyday routines give a little', () => {
  const r = rewardFor(task({ repeat: 'fixed', every_n: 1, every_unit: 'day', window_start: '21:00', window_end: '23:00', due_on: TODAY }), TODAY);
  assert.deepEqual(r, { xp: 4, why: 'routine' });
  assert.equal(rewardFor(task({ repeat: 'fixed', every_n: 1, every_unit: 'day', due_on: '2026-10-01' }), TODAY).xp, 4); // no overdue bonus
  assert.equal(rewardFor(task({ repeat: 'fixed', every_n: 1, every_unit: 'week', due_on: TODAY }), TODAY).xp, 8);
});

test('rewards: put off longer = more, up to +20', () => {
  assert.equal(rewardFor(task({ created_at: '2026-10-27T12:00:00Z' }), TODAY).xp, 10); // a week: nothing yet
  const old = rewardFor(task({ created_at: '2026-10-06T12:00:00Z' }), TODAY); // 4 weeks
  assert.equal(old.xp, 17);
  assert.equal(old.why, 'put off 4 weeks');
  assert.equal(rewardFor(task({ created_at: '2025-01-01T12:00:00Z' }), TODAY).xp, 30);
  // flexible chore past its max
  const chore = rewardFor(task({ repeat: 'flex', ideal_days: 7, max_days: 14, last_done: '2026-10-10' }), TODAY);
  assert.deepEqual(chore, { xp: 20, why: '10 days overdue' });
  // past a deadline counts double
  assert.equal(rewardFor(task({ deadline: '2026-10-30' }), TODAY).xp, 18);
});

test('rewards: phone calls are double, capped at 50', () => {
  assert.ok(isCall({ title: 'Call dentist', tags: [] }));
  assert.ok(isCall({ title: 'phone the bank', tags: [] }));
  assert.ok(isCall({ title: 'Insurance', tags: ['call'] }));
  assert.ok(isCall({ title: 'Make a phone call to Mom', tags: [] }));
  assert.ok(!isCall({ title: 'Charge phone', tags: [] }));
  assert.ok(!isCall({ title: 'Recall the details', tags: [] }));
  assert.deepEqual(rewardFor(task({ title: 'Call dentist' }), TODAY), { xp: 20, why: 'phone call' });
  const big = rewardFor(task({ title: 'Call insurance', importance: 1, minutes: 45, created_at: '2026-08-01T12:00:00Z' }), TODAY);
  assert.equal(big.xp, CAP);
  assert.match(big.why, /^phone call · 45 min job · put off \d+ weeks · important · max reward$/);
});

test("Claude's critter line doesn't name an egg", async () => {
  const { sentence } = await import('../src/critters.js');
  const egg = sentence({ name: '', level: 0, into: 20, need: 80 });
  assert.equal(egg, "The egg hasn't hatched yet: 20/80 XP until it does.");
  assert.match(sentence({ name: 'Pip', level: 3, into: 10, need: 104, days: 5 }), /^Pip is level 3 of 20 \(94 XP to level 4\)/);
});

test('growth stages: only the ones already reached, with the day each was reached', async () => {
  const { stagesReached, xpToLevel } = await import('../public/lib/xp.js');
  const { stagesOf } = await import('../src/critters.js');
  assert.deepEqual(stagesReached(0), [{ stage: 'egg', level: 0 }]);
  assert.deepEqual(stagesReached(7).map(s => s.stage), ['egg', 'baby', 'child']);
  assert.equal(stagesReached(MAX_LEVEL).length, STAGES.length);
  assert.equal(xpToLevel(0), 0);
  assert.equal(xpToLevel(1), 80);
  assert.equal(xpToLevel(MAX_LEVEL), TOTAL);

  // 80 XP on Nov 2 hatches it; reaching level 5 takes xpToLevel(5) in all, crossed on Nov 9.
  const log = [{ xp: 50, at: '2026-11-01T15:00:00Z' }, { xp: 30, at: '2026-11-02T15:00:00Z' },
    { xp: xpToLevel(5) - 80 - 1, at: '2026-11-05T15:00:00Z' }, { xp: 1, at: '2026-11-09T15:00:00Z' }, { xp: 10, at: '2026-11-10T15:00:00Z' }];
  const env = { TZ: 'America/New_York', DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: log }) }) }) } };
  const c = { id: 1, born_at: '2026-11-01T02:00:00Z', ...progress(log.reduce((a, r) => a + r.xp, 0)) };
  assert.deepEqual(await stagesOf(env, c), [
    { stage: 'egg', level: 0, on: '2026-10-31' }, // arrived 10 PM local the day before
    { stage: 'baby', level: 1, on: '2026-11-02' },
    { stage: 'child', level: 5, on: '2026-11-09' },
  ]);
});
