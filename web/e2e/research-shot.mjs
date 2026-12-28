// Research Lab screenshot for the README: runs the budget sweep on the seeded fictional workspace
// and fails if the run fails or the page shows an error. Usage (dev servers running, seeded DB):
//   node e2e/research-shot.mjs <out.png> [role label] [dark]
import { chromium } from "@playwright/test";

const [out, role = "Sustainability officer", theme = "dark"] = process.argv.slice(2);
const base = "http://localhost:5173";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: theme === "dark" ? "dark" : "light" });
const page = await ctx.newPage();
await page.goto(`${base}/login`);
await page.getByRole("button", { name: new RegExp(`^${role}$`) }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.goto(`${base}/research`);
await page.getByText("Budget sweep on workspace candidates").first().click();
await page.getByRole("button", { name: /Run experiment/ }).click();
await page.getByText("Latest result").waitFor();
await page.waitForLoadState("networkidle");
await page.waitForTimeout(1200);
const main = await page.locator("main").innerText();
if (/Traceback|Error:|failed/i.test(main)) {
  console.error(main.slice(0, 2000));
  throw new Error("The Research Lab shows a failed run or an error; not capturing it.");
}
await page.getByText("Experiment completed").waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});
// A tall viewport rather than a stitched full-page capture, so the fixed sidebar is drawn in full.
const h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.querySelector("main")?.scrollHeight ?? 0));
await page.setViewportSize({ width: 1440, height: Math.max(900, Math.min(h + 40, 2400)) });
await page.waitForTimeout(500);
await page.screenshot({ path: out });
console.log("captured", out);
await browser.close();
