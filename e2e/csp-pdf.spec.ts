import { test, expect, type Page } from "@playwright/test";
import { statSync } from "node:fs";

// #670 / #538: the group page's PDF export on a production build. Two claims, both asserted:
//   1. the download produces a file with bytes in it - not that a button was clicked;
//   2. the console carries no CSP violation across the whole download.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const GROUP = "22222222-2222-4222-8222-222222222222";

async function signIn(page: Page) {
  await page.goto("/en/login");
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, {
    timeout: 45_000,
  });
}

test("the group PDF downloads, and the console has zero CSP violations", async ({ page }) => {
  const messages: string[] = [];
  page.on("console", (m) => messages.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));

  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto(`/en/dashboard/groups/${GROUP}`);
  await page.waitForSelector("[aria-label], h1", { timeout: 45_000 });

  await page.getByRole("button", { name: /download/i }).first().click();
  const pdfItem = page.getByRole("menuitem", { name: /pdf/i }).first();
  await pdfItem.waitFor({ state: "visible", timeout: 15_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 90_000 }),
    pdfItem.click(),
  ]);

  const path = await download.path();
  const bytes = path ? statSync(path).size : 0;
  console.log(`DOWNLOAD name=${download.suggestedFilename()} bytes=${bytes}`);

  const violations = messages.filter((m) =>
    /content security policy|refused to (load|execute|connect|apply|create)/i.test(m)
  );
  console.log(`CSP_VIOLATIONS=${violations.length}`);
  for (const v of violations) console.log(`VIOLATION ${v}`);

  expect(bytes).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});
