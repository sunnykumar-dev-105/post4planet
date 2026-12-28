import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Seeded ids (src/data/local/seed.ts): office n has id 00000000-0000-4000-8000-<0x1000 + n>.
const R1 = '00000000-0000-4000-8000-000000001065';

const problems = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  problems.set(page, list);
  page.on('console', (m) => { if (m.type() === 'error') list.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) list.push(`HTTP ${r.status()} ${r.url()}`); });
});
test.afterEach(async ({ page }) => { expect(problems.get(page), 'console errors, CSP violations or failed requests').toEqual([]); });

async function openDemo(page: Page) {
  await page.goto('/app/'); // the fictional demo is the default entry: no account, no chooser
  await expect(page.locator('main h1')).toContainText('Northfield Circle');
}
async function actAs(page: Page, name: string) {
  const select = page.getByLabel('Act as a demo person');
  const value = await select.locator('option', { hasText: name }).getAttribute('value');
  await select.selectOption(value!);
  await expect(select.locator('option:checked')).toContainText(name);
}
async function go(page: Page, path: string) {
  await page.goto(`/app${path}`);
  await expect(page.locator('main h1')).toBeVisible();
}
async function noOverflow(page: Page) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > vw + 1 && !e.closest('[role="region"], .overflow-x-auto, .overflow-auto, dialog'))
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} → ${Math.round(e.getBoundingClientRect().right)}`).slice(0, 4);
    return { over: document.documentElement.scrollWidth - vw, wide };
  });
  expect(r.over, `horizontal overflow on ${page.url()}: ${r.wide.join(' ; ')}`).toBeLessThanOrEqual(1);
}
async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
}

test('the research website keeps its strict CSP; /app/ gets the app CSP and route rewrites', async ({ page, request }) => {
  const site = await request.get('/');
  expect(site.headers()['content-security-policy']).toContain("default-src 'none'");
  const app = await request.get('/app/');
  const csp = app.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).not.toContain("default-src 'none'");
  expect((await request.get('/app/invest')).status()).toBe(200);
  expect((await request.get(`/app/office/${R1}`)).status()).toBe(200);
  expect((await request.get('/app/no-such-page')).status()).toBe(404);
  const asset = (await app.text()).match(/\/app\/assets\/[^"]+\.js/)![0];
  expect((await request.get(asset)).headers()['content-type']).toContain('javascript');
  await page.goto('/');
  await expect(page.locator('h1')).toBeVisible();
});

test('the website offers launch, install and Android download, and never links a missing release', async ({ page }) => {
  // No release yet: the button must say so, not link to a file.
  await page.route('https://api.github.com/**', (r) => r.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Launch Web App' }).first()).toHaveAttribute('href', '/app/');
  await expect(page.getByRole('link', { name: 'Install Web App' })).toHaveAttribute('href', '#install');
  await expect(page.getByRole('link', { name: 'Android App: not released yet' }).first()).toHaveAttribute('href', '#get-the-app');
  await expect(page.locator('#android-status')).toContainText('no signed Android release yet');
  await expect(page.getByText(/delivers only to the project team’s own addresses/)).toBeVisible();
  await noOverflow(page);
  await axe(page);
  // A published release with APKs: link the arm64 file, list all of them. Drafts are ignored.
  await page.unroute('https://api.github.com/**');
  const asset = (name: string, size: number) => ({ name, size, browser_download_url: `https://github.com/sunnykumar-dev-105/post4planet/releases/download/android-v0.3.0/${name}` });
  await page.route('https://api.github.com/**', (r) => r.fulfill({ json: [
    { draft: true, prerelease: false, tag_name: 'android-v9', assets: [asset('app-arm64-v8a-release.apk', 1)] },
    { draft: false, prerelease: false, tag_name: 'android-v0.3.0', published_at: '2026-12-28T00:00:00Z', html_url: 'https://github.com/sunnykumar-dev-105/post4planet/releases/tag/android-v0.3.0',
      assets: [asset('app-arm64-v8a-release.apk', 37_778_404), asset('app-armeabi-v7a-release.apk', 29_224_534), asset('SHA256SUMS.txt', 300)] },
  ] }));
  await page.reload();
  const dl = page.getByRole('link', { name: /^Download Android App \(36\.0 MiB\)$/ }).first();
  await expect(dl).toHaveAttribute('href', /android-v0\.3\.0\/app-arm64-v8a-release\.apk$/);
  await expect(page.locator('#android-status')).toContainText('Release android-v0.3.0');
  await expect(page.locator('#android-status li')).toHaveCount(2);
});

test('a first visit opens the demo directly, with sign-in one link away', async ({ page }) => {
  await page.goto('/app/');
  await expect(page.getByText(/Demo network · this browser only · fictional/)).toBeVisible();
  await expect(page.getByLabel('Act as a demo person')).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to a real workspace' }).click();
  await expect(page).toHaveURL(/\/app\/\?signin$/);
  await expect(page.getByRole('heading', { name: 'Explore the demo network' })).toBeVisible();
  await noOverflow(page);
  await axe(page);
});

test('sign-in screen states the cloud status and the email limits honestly', async ({ page }) => {
  await page.goto('/app/?signin');
  const configured = await page.getByLabel('Email').isVisible();
  if (!configured) {
    await expect(page.getByText('not connected to a cloud workspace')).toBeVisible();
  } else {
    await page.getByRole('button', { name: 'Create account' }).first().click();
    await page.getByText('Email not arriving?').click();
    await expect(page.getByText(/only delivers to the project team's own addresses/)).toBeVisible();
    await expect(page.getByRole('link', { name: /open the fictional .* demo/ })).toHaveAttribute('href', '/app/');
  }
  await noOverflow(page);
  await axe(page);
});

test('every page renders for its roles, without overflow or accessibility violations', async ({ page }) => {
  test.setTimeout(240_000);
  await openDemo(page);
  const tour: [string, string[]][] = [
    ['Meera Iyer', ['/', `/office/${R1}`, '/continuity', '/reporting', '/invest', '/projects', '/benchmark', '/fleet', '/evidence', '/verify', '/field', '/lab', '/workspace']],
    ['Vikram Rao', ['/approvals']],
    ['Ramesh Yadav', ['/field', '/']],
  ];
  for (const [person, paths] of tour) {
    await actAs(page, person);
    for (const p of paths) {
      await go(page, p);
      await page.waitForLoadState('networkidle');
      await noOverflow(page);
      await axe(page);
    }
  }
});

test('jurisdiction: a rural postmaster sees only their office; field staff are refused approvals', async ({ page }) => {
  await openDemo(page);
  await actAs(page, 'Ramesh Yadav');
  await go(page, '/');
  await expect(page.locator('main h1')).toHaveText('Kesar Branch Office');
  await expect(page.getByLabel('Your jurisdiction')).toContainText('Riverside Division › Kesar Branch Office');
  await actAs(page, 'Anil Kumar');
  await go(page, '/approvals');
  await expect(page.getByText('Not available for your role')).toBeVisible();
});

test('continuity: field report, postmaster restores service, independent verifier checks', async ({ page }) => {
  await openDemo(page);
  await actAs(page, 'Anil Kumar');
  await go(page, '/field');
  await page.getByLabel('What happened').selectOption('connectivity');
  await page.getByLabel('Effect on service').selectOption('closed');
  await page.getByLabel('Description').fill('Counter system down; office closed to the public.');
  await page.getByRole('button', { name: 'Report disruption' }).click();
  await expect(page.getByText('Disruption reported.')).toBeVisible();

  await actAs(page, 'Ramesh Yadav');
  await go(page, '/continuity');
  await page.getByRole('button', { name: /connectivity · Kesar Branch Office/ }).click();
  await page.getByRole('dialog').getByLabel('How was service restored?').fill('Restarted the router and the counter terminal; service back.');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark service restored' }).click();
  await expect(page.getByText('Marked as restored.')).toBeVisible();

  await actAs(page, 'Lata Menon');
  await go(page, '/continuity');
  await page.getByRole('button', { name: 'To verify' }).click();
  await page.getByRole('button', { name: /connectivity · Kesar Branch Office/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Verify restoration' }).click();
  await expect(page.getByText('Verified.')).toBeVisible();
});

test('investment: service-safe optimum, server re-check, approval against the region budget', async ({ page }) => {
  await openDemo(page);
  await actAs(page, 'Dev Patel');
  await go(page, '/invest');
  await page.getByRole('button', { name: 'Find the best service-safe plan' }).click();
  await expect(page.getByText('optimal — search completed')).toBeVisible();
  await expect(page.getByText('₹8,23,732').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Method comparison' })).toContainText('H1A R1A R2A U1A U2A');
  await expect(page.getByRole('region', { name: 'Method comparison' })).toContainText("floors broken");
  await noOverflow(page);
  await axe(page);
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText('Submitted. The server re-checked the plan')).toBeVisible();

  await actAs(page, 'Joseph Mathew');
  await go(page, '/approvals');
  await page.getByLabel('Reason for the decision').fill('Keeps every rural service floor within the region budget.');
  await page.getByRole('button', { name: 'Approve and reserve budget' }).click();
  await expect(page.getByText('Approved. The budget is reserved')).toBeVisible();
  await actAs(page, 'Sunita Bose');
  await go(page, '/projects');
  await expect(page.getByRole('button', { name: 'Accessible approach and counter retrofit' })).toBeVisible();
});

test('reporting: completeness matrix shows missing cells and exports CSV', async ({ page }) => {
  await openDemo(page);
  await go(page, '/reporting');
  await expect(page.getByRole('region', { name: 'Indicator completeness matrix' }).getByRole('button', { name: /Missing/ }).first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^post4planet-indicators-FY\d{4}-\d{2}\.csv$/);
});

test('research lab reproduces every cell of results.csv', async ({ page }) => {
  await openDemo(page);
  await actAs(page, 'Dev Patel');
  await go(page, '/lab');
  await page.getByRole('button', { name: 'Run reproduction' }).click();
  await expect(page.getByText('60 of 60 cells match')).toBeVisible();
  await expect(page.getByText('307 portfolios fit the cost and staff limits; 61 meet every service requirement')).toBeVisible();
});

test('evidence: in-browser OCR suggests bill figures; an independent verifier verifies', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemo(page);
  await actAs(page, 'Ramesh Yadav');
  await go(page, '/evidence');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 460;
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#141414'; g.font = '30px Arial, Helvetica, sans-serif';
    ['NORTHFIELD POWER - FICTIONAL BILL', 'Meter No: NF-00417', 'Bill period 01/04/2026 to 30/04/2026', 'Units consumed: 4,812', 'Net amount payable Rs 45,230.50', `Ref ${Math.random().toString(36).slice(2, 10)}`]
      .forEach((t, i) => g.fillText(t, 40, 60 + i * 70));
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Office').selectOption(R1);
  await page.getByLabel('Photo or PDF (5 MB at most)').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.getByRole('button', { name: 'Save evidence' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Text read by OCR')).toBeVisible({ timeout: 120_000 });
  await expect(dialog.getByLabel('Quantity (kWh or kL)')).toHaveValue('4812');
  await expect(dialog.getByLabel('Amount (₹)')).toHaveValue('45230.5');
  await expect(dialog.getByLabel('Period start')).toHaveValue('2026-04-01');
  await dialog.getByRole('button', { name: /Confirm/ }).click();
  await expect(page.getByText('Confirmed. It now waits')).toBeVisible();

  await actAs(page, 'Lata Menon');
  await go(page, '/verify');
  await page.getByRole('tab', { name: /Evidence/ }).click();
  await page.locator('li', { hasText: '4812' }).getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('Verified.')).toBeVisible();
});

test('works offline once loaded: a weekly report is still saved', async ({ page, context }) => {
  await openDemo(page);
  await actAs(page, 'Ramesh Yadav');
  await go(page, '/field');
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await expect(page.getByText('offline — demo still works')).toBeVisible();
  await page.getByLabel('Week starting').selectOption({ index: 3 });
  await page.getByLabel('Hours open').fill('22');
  await page.getByRole('button', { name: 'Save weekly report' }).click();
  await expect(page.getByText(/Weekly report saved|already has a report/)).toBeVisible();
  await context.setOffline(false);
});

test('deep links reload into the app, and the chosen person survives a reload', async ({ page }) => {
  await openDemo(page);
  await actAs(page, 'Farah Khan');
  await page.goto(`/app/office/${R1}`);
  await expect(page.locator('main h1')).toHaveText('Kesar Branch Office');
  await page.reload();
  await expect(page.getByLabel('Act as a demo person').locator('option:checked')).toContainText('Farah Khan');
});
