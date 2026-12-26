import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

const demo = async (page: Page, label: string) => {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`^${label}$`) }).click();
  await expect(page).not.toHaveURL(/login/);
};

async function selectPlace(page: Page, text: string) {
  const sel = page.getByLabel("Place");
  await sel.selectOption((await sel.locator("option", { hasText: text }).first().getAttribute("value"))!);
}

function billPng(): string {
  const out = path.resolve("test-results", `bill-${Date.now()}.png`);
  const py = process.platform === "win32" ? "..\\.venv\\Scripts\\python" : "../.venv/bin/python";
  execFileSync(py, [path.resolve("e2e", "make_bill.py"), out]);
  return out;
}

test("registers a new institution and starts with an empty, isolated workspace", async ({ page }) => {
  const id = Date.now();
  await page.goto("/register");
  await page.getByLabel("Your name").fill("E2E Admin");
  await page.getByLabel("Work email").fill(`e2e-${id}@example.test`);
  await page.getByLabel("Password").fill("a-long-e2e-password-42");
  await page.getByLabel("Network or organisation name").fill(`E2E Division ${id}`);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible();
  await expect(page.getByText("Your workspace is ready")).toBeVisible();
  await page.goto("/evidence");
  await expect(page.getByText("No evidence here")).toBeVisible();
});

test("field staff navigation is short and administration is refused", async ({ page }) => {
  await demo(page, "Field staff");
  const nav = page.getByRole("navigation", { name: "Workspaces" });
  await expect(nav.getByRole("link", { name: "Field Operations" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Network Decision Studio" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Economics" })).toHaveCount(0);
  await page.goto("/finance");
  await expect(page.getByText(/does not have access/)).toBeVisible();
});

test("captures a bill, reads it with OCR, corrects and confirms it", async ({ page }) => {
  await demo(page, "Office manager");
  await page.goto("/evidence/capture");
  await page.getByRole("radio", { name: /Electricity bill/ }).click();
  await page.locator('input[type=file][accept^="image/jpeg"]').setInputFiles(billPng());
  await page.getByRole("button", { name: "Upload and read values" }).click();
  await expect(page.getByText("Check every value against the original")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: /Units consumed/ })).toHaveValue("3333");
  await page.getByRole("textbox", { name: /Units consumed/ }).fill("3330");
  const site = page.getByRole("combobox", { name: "Site" });
  const canteen = await site.locator("option", { hasText: "Amberpur HO" }).getAttribute("value");
  await site.selectOption(canteen!);
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes("/confirm/")), page.getByRole("button", { name: /Confirm/ }).click()]);
  expect(resp.status(), await resp.text()).toBe(200);
  await expect(page.getByText("Awaiting verification").first()).toBeVisible();
  await expect(page.getByText(/corrected from “3333”/)).toBeVisible();
});

test("reports a field issue, which is routed automatically", async ({ page }) => {
  await demo(page, "Field staff");
  await page.goto("/care/new");
  await page.getByRole("radio", { name: "Power outage" }).click();
  await selectPlace(page, "Dhanpur BO");
  await page.getByLabel("Short title").fill(`E2E outage ${Date.now()}`);
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText(/Routed automatically/)).toBeVisible();
});

test("an offline report is queued and syncs exactly once on reconnect @mobile", async ({ page, context }) => {
  await demo(page, "Field staff");
  await page.goto("/care/new");
  await selectPlace(page, "Dhanpur BO");
  const title = `Offline report ${Date.now()}`;
  await page.getByLabel("Short title").fill(title);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText(/saved and will be sent automatically/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Offline/ })).toBeVisible();
  await context.setOffline(false);
  // Reconnecting triggers the automatic queue flush; the indicator disappears once everything is synced.
  await expect(page.getByRole("button", { name: /^(\d+ to sync|Offline)$/ })).toHaveCount(0, { timeout: 30_000 });
  await page.goto("/care?f=mine");
  await expect(page.getByText(title).filter({ visible: true })).toHaveCount(1);
  await page.reload();
  await expect(page.getByText(title).filter({ visible: true })).toHaveCount(1);
});

test("a form draft is restored after reload", async ({ page }) => {
  await demo(page, "Office manager");
  await page.goto("/care/new");
  await page.getByLabel("Short title").fill("Draft that must survive");
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByLabel("Short title")).toHaveValue("Draft that must survive");
});

test("decision studio reproduces the research plan and shows the cost of protection", async ({ page }) => {
  await demo(page, "Central administration");
  await page.goto("/decisions");
  await page.getByRole("button", { name: /Last result/ }).first().click();
  await expect(page.getByText("Proven best plan under the stated model and inputs.")).toBeVisible();
  await expect(page.getByText("The cost of protecting the mission")).toBeVisible();
  await expect(page.getByText(/would breach protected service/).first()).toBeVisible();
  await expect(page.getByText(/8\.2 L/).first()).toBeVisible();
});

test("research lab reproduces the published synthetic study", async ({ page }) => {
  await demo(page, "Sustainability officer");
  await page.goto("/research");
  await page.getByRole("button", { name: /Reproduce the scenario study/ }).click();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByText(/17\/17 reproduction checks match/)).toBeVisible({ timeout: 30_000 });
});

test("BRSR studio computes coverage and lists missing offices", async ({ page }) => {
  await demo(page, "Central administration");
  await page.goto("/brsr");
  await expect(page.getByText("Disclosure completeness")).toBeVisible();
  await expect(page.getByText(/Principle 6/)).toBeVisible();
  await expect(page.getByText(/Missing:/).first()).toBeVisible();
});

test("resilience scenario reports lost counter hours", async ({ page }) => {
  await demo(page, "Central administration");
  await page.goto("/resilience");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText("counter hours lost")).toBeVisible();
});
