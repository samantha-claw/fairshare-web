import { test, expect, type Page } from "@playwright/test";

// #282: on a 390px viewport a group's tab strip shows four of its six tabs and needs a horizontal
// scroll to reach the last two. The strip is `w-full overflow-x-auto` with six `px-4` triggers inside
// a `max-w-4xl px-4` column, so at 390px the content is wider than the box and the overflow is silent:
// no scrollbar on a phone, no fade, no arrow - nothing tells a reader there is more.
//
// This case states the defect as a number before anything is changed: how wide the strip's content is
// against how wide its box is, and which tabs sit outside it. The assertion is the property the page
// should have - every tab inside the strip at 390px - so it fails at this head and is the fail-before
// for whatever fix follows.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page) {
  await page.goto("/en/login");
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

const GROUP_HREF = /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;

async function openFirstGroup(page: Page) {
  await page.goto("/en/dashboard");
  await page.waitForSelector('a[href*="/dashboard/groups/"]', { timeout: 45_000 });
  const links = page.locator('a[href*="/dashboard/groups/"]');
  const count = await links.count();
  for (let index = 0; index < count; index += 1) {
    const href = await links.nth(index).getAttribute("href");
    if (href && GROUP_HREF.test(href)) {
      await page.goto(href);
      await expect(page.locator('[role="tablist"]'), `the group page did not mount: ${href}`).toBeVisible({
        timeout: 45_000,
      });
      return href;
    }
  }
  throw new Error("no group link with an id shape on the dashboard, so there is no group page to measure");
}

test("#282 a group's six tabs fit their strip at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openFirstGroup(page);

  const strip = page.locator('[role="tablist"]');
  await strip.waitFor({ state: "visible", timeout: 45_000 });

  const reading = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[role="tablist"]');
    if (list === null) return null;
    const style = getComputedStyle(list);
    const box = list.getBoundingClientRect();
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => {
      const rect = tab.getBoundingClientRect();
      return {
        label: (tab.textContent ?? "").trim().slice(0, 20),
        left: Number(rect.left.toFixed(1)),
        right: Number(rect.right.toFixed(1)),
        // Inside the box means both edges are within it, not merely overlapping it.
        inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5,
      };
    });
    return {
      overflowX: style.overflowX,
      scrollWidth: list.scrollWidth,
      clientWidth: list.clientWidth,
      scrollLeft: list.scrollLeft,
      box: { left: Number(box.left.toFixed(1)), right: Number(box.right.toFixed(1)) },
      tabs,
    };
  });

  expect(reading, "no tab strip on the group page").not.toBeNull();
  // The premise: this is the six-tab strip the issue describes, in a box that scrolls rather than wraps.
  expect(reading!.tabs.length, `the strip has ${reading!.tabs.length} tabs, not the six this case is about`).toBe(6);
  expect(reading!.overflowX, "the strip does not scroll, so the overflow the issue describes cannot happen here").not.toBe(
    "visible"
  );

  const outside = reading!.tabs.filter((tab) => !tab.inside);
  console.log(
    "group tabs",
    JSON.stringify({
      scrollWidth: reading!.scrollWidth,
      clientWidth: reading!.clientWidth,
      overflow: reading!.scrollWidth - reading!.clientWidth,
      box: reading!.box,
      visible: reading!.tabs.length - outside.length,
      outside: outside.map((tab) => `${tab.label} [${tab.left}, ${tab.right}]`),
    })
  );

  expect(
    outside.map((tab) => `${tab.label} [${tab.left}, ${tab.right}]`),
    `at 390px the strip's content is ${reading!.scrollWidth}px in a ${reading!.clientWidth}px box and these tabs sit outside it, reachable only by a horizontal scroll nothing signals`
  ).toEqual([]);
});
