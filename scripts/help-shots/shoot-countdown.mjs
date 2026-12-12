// Christmas countdown help screenshots (countdown-bedtime, countdown-home), after seed-countdown.mjs.
// Shown as Saturday Nov 28, 11:06 AM: 26 days left, so the sign item reads "26 days" whatever today is.
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const T = process.env.TOKEN, BASE = 'http://localhost:8787', OUT = process.argv[2] || './';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 293, height: 380 }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
await ctx.addCookies([{ name: 'td_token', value: T, url: BASE }]);
const page = await ctx.newPage();
await page.clock.setFixedTime(new Date('2026-11-28T16:06:00Z'));
const as26 = s => s.replace(/Change the sign to \d+ days?/g, 'Change the sign to 26 days');
await page.route(/\/api\/(dashboard|routines\/\d+)$/, async route => {
  let j = JSON.parse(as26(await (await route.fetch()).text()));
  if (j.next) j = { ...j, now: { ...j.now, weekday: 6 }, critter: null, countdown: j.countdown && { ...j.countdown, days: 26 } };
  await route.fulfill({ json: j });
});
const routines = await (await fetch(BASE + '/api/routines', { headers: { authorization: 'Bearer ' + T } })).json();
const bed = routines.find(r => r.name === 'My bedtime');
await page.goto(BASE + '/#/routine/' + bed.id); await page.waitForTimeout(900);
await page.screenshot({ path: OUT + 'countdown-bedtime.png', fullPage: true });
await page.goto(BASE + '/'); await page.waitForTimeout(900);
await page.screenshot({ path: OUT + 'countdown-home.png', fullPage: true });
console.log('done');
await b.close();
