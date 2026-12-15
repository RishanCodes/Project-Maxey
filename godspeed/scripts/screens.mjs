// Usage: node scripts/screens.mjs <baseUrl> <outDir> [routes...]  — captures desktop + mobile screenshots.
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
const [base = 'http://localhost:4173/', out = '.e2e/shots', ...routes] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const list = routes.length ? routes : ['/'];
const browser = await chromium.launch();
const errors = [];
for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }], ['mobile', { ...devices['iPhone 14'] }]]) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => localStorage.setItem('godspeed.workspace', 'example'));
  const page = await ctx.newPage();
  if (process.env.AT) {
    const [h, m] = process.env.AT.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    await page.clock.setSystemTime(d);
  }
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`));
  for (const r of list) {
    await page.goto(base + '#' + r);
    await page.waitForTimeout(r === list[0] ? 3500 : 1500);
    const name = `${label}-${(r.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home')}.png`;
    await page.screenshot({ path: `${out}/${name}`, fullPage: label === 'mobile' ? false : false });
    console.log('saved', name);
  }
  await ctx.close();
}
await browser.close();
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
