// Help-page screenshots of the task edit form (details, details-more), with made-up tasks only.
// Start `wrangler dev --port 8787` on a fresh scratch DB (`--persist-to <dir>`), then from this folder:
//   PUB=<repo folder> TOKEN=<API_TOKEN in .dev.vars> node seed.mjs && PUB=... TOKEN=... node shoot.mjs <out dir>/
// Convert the PNGs to .webp in public/help-img/.
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = process.env.PUB + '/public/lib/';
const { rank } = await import(L + 'rank.js');
const { localNow } = await import(L + 'dates.js');
const { withOwed } = await import(L + 'accrue.js');
const T = process.env.TOKEN;
const BASE = 'http://localhost:8787';
const AT = new Date('2026-11-25T18:14:00Z'); // Wednesday 1:14 PM New York
const OUT = process.argv[2] || './';

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
await ctx.addCookies([{ name: 'td_token', value: T, url: BASE }]);
const page = await ctx.newPage();
await page.clock.setFixedTime(AT);
await page.route('**/api/dashboard', async route => {
  const real = await (await route.fetch()).json();
  const tasks = await (await fetch(BASE + '/api/tasks?status=active', { headers: { authorization: 'Bearer ' + T } })).json();
  const list = (tasks.tasks || tasks).map(t => withOwed(t, '2026-11-25'));
  const ranked = rank(list, localNow('America/New_York', AT), { top: 1000, routines: [] });
  await route.fulfill({ json: { ...real, ...ranked, critter: null, meal: null, countdown: null } });
});
const shot = (name, full = false) => page.screenshot({ path: OUT + name + '.png', fullPage: full });

const all = await (await fetch(BASE + '/api/tasks?status=active', { headers: { authorization: 'Bearer ' + T } })).json();
const robin = (all.tasks || all).find(t => t.title.includes('Robin'));
await page.goto(BASE + '/#/task/' + robin.id); await page.waitForTimeout(800);
await page.getByText('Edit…', { exact: true }).or(page.getByText('Edit...', { exact: true })).first().click(); await page.waitForTimeout(800); await shot('details', true);
await page.click('summary:has-text("More options")'); await page.waitForTimeout(400); await shot('details-more', true);
console.log('done');
await b.close();
