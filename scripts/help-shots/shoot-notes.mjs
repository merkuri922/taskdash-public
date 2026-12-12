// Help screenshots for "Notes in the tap menu" (public copy). Same usage as shoot.mjs, after seed-notes.mjs.
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const T = process.env.TOKEN;
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || './';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 393, height: 659 }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
await ctx.addCookies([{ name: 'td_token', value: T, url: BASE }]);
const page = await ctx.newPage();
await page.clock.setFixedTime(new Date('2026-12-10T07:13:00Z')); // 2:13 AM
await page.route('**/api/dashboard', async route => route.fulfill({ json: { ...(await (await route.fetch()).json()), critter: null, meal: null, countdown: null } }));
const all = await (await fetch(BASE + '/api/tasks?status=active', { headers: { authorization: 'Bearer ' + T } })).json();
const find = s => (all.tasks || all).find(t => t.title.includes(s)).id;
const shot = async name => { await page.evaluate(() => document.activeElement?.blur()); await page.waitForTimeout(150); return page.screenshot({ path: OUT + name + '.png' }); };
await page.goto(BASE + '/#/task/' + find('field trip')); await page.waitForTimeout(900); await shot('notes-after-short');
await page.goto(BASE + '/'); await page.waitForTimeout(400);
await page.goto(BASE + '/#/task/' + find('napkins')); await page.waitForTimeout(900); await shot('notes-after-long');
await page.getByText('Show all notes').click(); await page.waitForTimeout(500); await shot('notes-after-long-open');
await page.getByText('Edit…', { exact: true }).or(page.getByText('Edit...', { exact: true })).first().click(); await page.waitForTimeout(800); await shot('notes-after-edit');
console.log('done');
await b.close();
