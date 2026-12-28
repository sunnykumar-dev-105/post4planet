// Captures the website's "running software" screenshots from the packaged app (cloud/pages/out),
// served locally with the same headers as Cloudflare Pages. Every capture is of the fictional
// demo. Run from cloud/app after `npm run build && node ../pages/build.mjs`:
//   node e2e/site-shots.mjs <outDir>
// Then convert to WebP for the site (see DEPLOYMENT.md). A capture fails if the page shows an
// error, so a broken screen cannot end up on the website.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const out = process.argv[2] ?? 'site-shots';
fs.mkdirSync(out, { recursive: true });
const base = 'http://localhost:8790';
const server = spawn(process.execPath, ['../pages/serve.mjs', '8790'], { stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }

const browser = await chromium.launch();
const problems = [];

async function session(viewport, fn) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: 'light' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
  await page.goto(base + '/app/');
  await page.getByLabel('Act as a demo person').waitFor();
  await fn(page);
  await ctx.close();
}
async function actAs(page, name) {
  const select = page.getByLabel('Act as a demo person');
  await select.selectOption(await select.locator('option', { hasText: name }).getAttribute('value'));
}
async function shot(page, name, { path, full = false, before } = {}) {
  if (path) await page.goto(base + '/app' + path);
  await page.locator('main h1').waitFor();
  if (before) await before(page);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);
  const text = await page.locator('main').innerText();
  if (/Something went wrong|Traceback|Error:|failed to/i.test(text)) throw new Error(`${name}: the page shows an error`);
  if (full) {
    // A tall viewport instead of a stitched full-page capture, so sticky headers stay at the top.
    const vp = page.viewportSize();
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: vp.width, height: Math.min(h, 4000) });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${name}.png` });
    await page.setViewportSize(vp);
  } else {
    await page.screenshot({ path: `${out}/${name}.png` });
  }
  console.log('captured', name);
}

const desktop = { width: 1400, height: 900 };
const R1 = '00000000-0000-4000-8000-000000001065';
await session(desktop, async (p) => {
  await actAs(p, 'Meera Iyer');
  await shot(p, 'network', { path: '/' });
  await shot(p, 'office', { path: `/office/${R1}` });
  await shot(p, 'continuity', { path: '/continuity' });
  await shot(p, 'reporting', { path: '/reporting' });
  await shot(p, 'fleet', { path: '/fleet' });
  await shot(p, 'invest', { path: '/invest' });
  await shot(p, 'lab', { path: '/lab', full: true, before: async (pg) => {
    await pg.getByRole('button', { name: 'Run reproduction' }).click();
    await pg.getByText('60 of 60 cells match').waitFor();
  } });
});
await session({ width: 820, height: 1180 }, async (p) => { await actAs(p, 'Meera Iyer'); await shot(p, 'tablet-benchmark', { path: '/benchmark' }); });
await session({ width: 390, height: 844 }, async (p) => { await actAs(p, 'Ramesh Yadav'); await shot(p, 'phone-field', { path: '/field' }); });

await browser.close();
server.kill();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
