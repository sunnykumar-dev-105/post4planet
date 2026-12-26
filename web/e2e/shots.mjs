// Targeted screenshots of deep views. Usage: node e2e/shots.mjs <outDir>
import { chromium } from "@playwright/test";
const out = process.argv[2];
const base = "http://127.0.0.1:5173";
const browser = await chromium.launch();
async function as(role, label, fn, vp = { width: 1440, height: 900 }, dark = false) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: "reduce", colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.getByRole("button", { name: new RegExp(`^${label}$`) }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await fn(page);
  await ctx.close();
}
const shot = async (page, name, full = true) => { await page.waitForLoadState("networkidle"); await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${name}.png`, fullPage: full }); };
await as("admin", "Central administration", async (p) => {
  await p.goto(`${base}/network`); await shot(p, "network-tree");
  await p.getByRole("radio", { name: /Map/ }).click(); await p.waitForTimeout(2500); await shot(p, "network-map", false);
  await p.goto(`${base}/decisions`); await p.getByRole("button", { name: /Last result/ }).first().click(); await shot(p, "decisions-run");
  await p.goto(`${base}/brsr`); await shot(p, "brsr");
  await p.goto(`${base}/services`); await shot(p, "services");
  await p.goto(`${base}/resilience`); await p.getByRole("button", { name: "Run" }).click(); await p.waitForTimeout(800); await shot(p, "resilience");
});
await as("so", "Sustainability officer", async (p) => {
  await p.goto(`${base}/branches`); await p.getByText("Nawada Kalan BO").first().click(); await shot(p, "branch-detail");
  await p.goto(`${base}/fleet`); await shot(p, "fleet");
  await p.goto(`${base}/research`); await p.getByRole("button", { name: "Run experiment" }).click(); await p.waitForTimeout(3000); await shot(p, "research-run");
}, undefined, true);
await as("field", "Field staff", async (p) => { await p.goto(`${base}/`); await shot(p, "mobile-field-home", false); await p.goto(`${base}/care/new`); await shot(p, "mobile-field-report", false); }, { width: 390, height: 844 });
await browser.close();
console.log("done");
