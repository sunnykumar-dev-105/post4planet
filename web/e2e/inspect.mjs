// Visual and runtime inspection: signs in to the sample workspace as each role and visits every workspace.
// Usage: node e2e/inspect.mjs <outDir> [baseUrl]
import { chromium } from "@playwright/test";
import fs from "node:fs";
const out = process.argv[2] ?? "screens";
const base = process.argv[3] ?? "http://127.0.0.1:5173";
fs.mkdirSync(out, { recursive: true });
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, mobile: { width: 390, height: 844 } };
const PLAN = {
  central_admin: ["/", "/network", "/branches", "/brsr", "/services", "/decisions", "/resilience", "/reports", "/governance", "/social", "/impact"],
  sustainability_officer: ["/evidence", "/environment", "/research", "/finance", "/admin"],
  divisional_officer: ["/care", "/assets", "/fleet", "/projects"],
  field_staff: ["/", "/care/new", "/fleet", "/evidence/capture"],
  office_manager: ["/branches"],
};
const LABEL = { central_admin: "Central administration", sustainability_officer: "Sustainability officer", divisional_officer: "Divisional officer", field_staff: "Field staff", office_manager: "Office manager" };
const browser = await chromium.launch();
const problems = [];
for (const [vp, size] of Object.entries(VIEWPORTS)) {
  for (const [role, paths] of Object.entries(PLAN)) {
    const ctx = await browser.newContext({ viewport: size, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => problems.push(`${vp} ${role} pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !m.text().includes("favicon") && problems.push(`${vp} ${role} console: ${m.text().slice(0, 200)}`));
    page.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && problems.push(`${vp} ${role} ${r.status()} ${r.url().replace(base, "")}`));
    await page.goto(`${base}/login`);
    await page.getByRole("button", { name: new RegExp(`^${LABEL[role]}$`) }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
    for (const p of paths) {
      await page.goto(`${base}${p}`);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 2) problems.push(`${vp} ${role} ${p} horizontal overflow ${overflow}px`);
      const name = `${vp}-${role}-${p.replace(/\//g, "_") || "home"}.png`;
      await page.screenshot({ path: `${out}/${name}`, fullPage: vp !== "desktop" ? false : true });
    }
    await ctx.close();
  }
}
await browser.close();
fs.writeFileSync(`${out}/problems.txt`, problems.join("\n"));
console.log(problems.length ? problems.join("\n") : "No problems detected");
