import { test, expect, type Page } from "@playwright/test";
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";

// #670 / #538: the group page's PDF export on a production build. Two claims, both asserted:
//   1. the download produces a PDF with bytes in it - not that a button was clicked;
//   2. the console carries no CSP violation across the whole download.
// The header half (wasm-unsafe-eval on the group route and nowhere else) is proven at the same head
// by tests/security-headers-csp.test.ts. This is the browser half: it needs the renderer to actually
// load and lay the document out under that header, which a header assertion cannot show.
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
  // The suite default is 90s; this test also carries a real login and a cold first visit, and the
  // renderer is fetched on demand and lays the document out in WASM before a single byte downloads.
  test.setTimeout(240_000);

  const messages: string[] = [];
  page.on("console", (m) => messages.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));

  // Chromium reports every blocked fetch or exec both as this event and as a console error. Counting
  // both, and asserting both are empty, means a violation cannot pass by being logged nowhere.
  await page.addInitScript(() => {
    const w = window as unknown as { __cspEvents: string[] };
    w.__cspEvents = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__cspEvents.push(`${e.violatedDirective} blocked=${e.blockedURI}`);
    });
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto(`/en/dashboard/groups/${GROUP}`);

  // Positive wait for the terminal state: the group header's own control, on the group's own URL.
  const exportButton = page.getByRole("button", { name: /^export$/i }).first();
  await expect(exportButton).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(new RegExp(`/en/dashboard/groups/${GROUP}$`));

  await exportButton.click();
  const pdfItem = page.getByRole("menuitem", { name: /pdf/i }).first();
  await expect(pdfItem).toBeVisible({ timeout: 15_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 180_000 }),
    pdfItem.click(),
  ]);

  const path = await download.path();
  const bytes = path ? statSync(path).size : 0;
  const magic = path ? readFileSync(path).subarray(0, 4).toString("latin1") : "";

  const events = await page.evaluate(
    () => ((window as unknown as { __cspEvents?: string[] }).__cspEvents ?? []) as string[]
  );
  const consoleViolations = messages.filter((m) =>
    /content security policy|refused to (load|execute|connect|apply|create)/i.test(m)
  );

  // Keep the file: the artifact upload covers test-results/, so the report itself leaves the runner
  // and the layout can be looked at instead of inferred from a byte count.
  if (path) {
    mkdirSync("test-results", { recursive: true });
    copyFileSync(path, "test-results/group-report.pdf");
  }

  console.log(`DOWNLOAD name=${download.suggestedFilename()} bytes=${bytes} magic=${JSON.stringify(magic)}`);
  for (const m of messages) console.log(`CONSOLE ${m}`);
  console.log(`CSP_VIOLATIONS=${events.length + consoleViolations.length}`);
  for (const v of events) console.log(`VIOLATION event ${v}`);
  for (const v of consoleViolations) console.log(`VIOLATION console ${v}`);

  expect(bytes).toBeGreaterThan(0);
  expect(magic).toBe("%PDF");
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  expect(events).toEqual([]);
  expect(consoleViolations).toEqual([]);
});
