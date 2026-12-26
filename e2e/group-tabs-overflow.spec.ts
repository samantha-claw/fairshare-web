import { test, expect, type Page } from "@playwright/test";

// #282: on a 390px viewport a group's tab strip shows four of its six tabs and needs a horizontal
// scroll to reach the last two. The strip is `w-full overflow-x-auto` with six `px-4` triggers inside
// a `max-w-4xl px-4` column, so at 390px the content is wider than the box and the overflow is silent:
// no scrollbar on a phone, no fade, no arrow - nothing tells a reader there is more.
//
// This case states the defect as a number before anything is changed: how wide the strip's content is
// against how wide its box is, and which tabs sit outside it. The assertion is the property the page
// should have - every tab inside the strip at 390px.
//
// #719: the row count depends on the settle badge, so the fixture is pinned and asserted. `e2e/seed.sql`
// holds no `settlements` rows, so no badge renders and the six labels fit 358px exactly. The case asserts
// that pin before it asserts the rows, with a message that names the badge rather than leaving a seed
// change to look like a layout regression.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

const GROUP_HREF = /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;

async function openFirstGroup(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/dashboard`);
  // The hrefs, not a visible element: at 390px the sidebar is `hidden md:flex`, so the first link matching
  // `/dashboard/groups/` is the sidebar's archived entry and it is not visible - waiting for it to be
  // visible timed out on the first run of this case.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('a[href*="/dashboard/groups/"]')].some((anchor) =>
        /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/.test(
          anchor.getAttribute("href") ?? ""
        )
      ),
    undefined,
    { timeout: 45_000 }
  );
  const hrefs = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/dashboard/groups/"]')].map(
      (anchor) => anchor.getAttribute("href") ?? ""
    )
  );
  const href = hrefs.find((candidate) => GROUP_HREF.test(candidate));
  if (href === undefined) {
    throw new Error("no group link with an id shape on the dashboard, so there is no group page to measure");
  }
  await page.goto(href);
  await expect(page.locator('[role="tablist"]'), `the group page did not mount: ${href}`).toBeVisible({
    timeout: 45_000,
  });
  return href;
}

// Both locales, because the acceptance is "labels stay visible in EN and AR" and Arabic labels are not
// the same widths as the English ones. A wrap that fits one and not the other would pass a single-locale
// case, which is the shape of proof this lane keeps having to replace.
for (const locale of ["en", "ar"] as const) {
  test(`#282 a group's six tabs fit their strip at 390px (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, locale);
    await openFirstGroup(page, locale);

    const strip = page.locator('[role="tablist"]');
    await strip.waitFor({ state: "visible", timeout: 45_000 });

    const reading = await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>('[role="tablist"]');
      if (list === null) return null;
      const style = getComputedStyle(list);
      const box = list.getBoundingClientRect();
      const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => {
        const rect = tab.getBoundingClientRect();
        // #719: the settle trigger can carry a badge - a `min-w-[20px] px-1.5` pill that widens the tab by
        // 20-28px and can wrap six labels to three rows with no layout change at all. The seed has no
        // settlements, so no badge should be here; the case records it so a seed change is visible.
        const badge = tab.querySelector<HTMLElement>("span.rounded-full");
        return {
          label: (tab.textContent ?? "").trim().slice(0, 20),
          left: Number(rect.left.toFixed(1)),
          right: Number(rect.right.toFixed(1)),
          top: Number(rect.top.toFixed(1)),
          // Inside the box means both edges are within it, not merely overlapping it.
          inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5,
          badge: badge === null ? null : Number(badge.getBoundingClientRect().width.toFixed(1)),
        };
      });
      return {
        overflowX: style.overflowX,
        scrollWidth: list.scrollWidth,
        clientWidth: list.clientWidth,
        box: { left: Number(box.left.toFixed(1)), right: Number(box.right.toFixed(1)) },
        rows: new Set(tabs.map((tab) => tab.top)).size,
        tabs,
      };
    });

    expect(reading, "no tab strip on the group page").not.toBeNull();
    // The premise: this is the six-tab strip the issue describes, in a box that scrolls rather than wraps
    // its own content away.
    expect(reading!.tabs.length, `the strip has ${reading!.tabs.length} tabs, not the six this case is about`).toBe(6);
    expect(reading!.overflowX, "the strip does not scroll, so the overflow the issue describes cannot happen here").not.toBe(
      "visible"
    );

    const outside = reading!.tabs.filter((tab) => !tab.inside);
    console.log(
      "group tabs",
      JSON.stringify({
        locale,
        scrollWidth: reading!.scrollWidth,
        clientWidth: reading!.clientWidth,
        overflow: reading!.scrollWidth - reading!.clientWidth,
        rows: reading!.rows,
        box: reading!.box,
        visible: reading!.tabs.length - outside.length,
        outside: outside.map((tab) => `${tab.label} [${tab.left}, ${tab.right}]`),
        labels: reading!.tabs.map((tab) => `${tab.label} ${(tab.right - tab.left).toFixed(0)}px`),
        badges: reading!.tabs.filter((tab) => tab.badge !== null).map((tab) => `${tab.label} ${tab.badge}px`),
      })
    );

    expect(
      outside.map((tab) => `${tab.label} [${tab.left}, ${tab.right}]`),
      `at 390px in ${locale} the strip's content is ${reading!.scrollWidth}px in a ${reading!.clientWidth}px box and these tabs sit outside it`
    ).toEqual([]);
    // #719: the pinned fixture, asserted. `e2e/seed.sql` inserts no `settlements` rows, so
    // `badge={data.pendingSettlements.length || undefined}` (`page.tsx:312`) renders no pill and the six
    // labels total 358px of a 358px box. One settlement would add 20-28px to the settle tab
    // (`components/ui/tabs.tsx:48`, `min-w-[20px] px-1.5` plus the trigger's `gap-1.5`) and the same
    // labels would wrap to three rows with no layout change. If this fails, the fixture gained a
    // settlement: pin it back, or update the row expectation below together with it.
    const badged = reading!.tabs.filter((tab) => tab.badge !== null);
    expect(
      badged.map((tab) => `${tab.label} badge ${tab.badge}px wide`),
      `a tab carries a settle badge, which widens it by 20-28px and can wrap the strip to three rows with no layout change; the seed is meant to hold no settlements. Re-pin the fixture, or change the row expectation below with it`
    ).toEqual([]);

    // Two rows is the shape LEAD ruled: a wrap that produced one row of icons would satisfy the box test
    // and fail the acceptance, so the rows are asserted too rather than inferred from the widths.
    expect(reading!.rows, `the strip laid out in ${reading!.rows} row(s); the ruling is two`).toBe(2);

    // The fail-before, inside this run. There is no pre-fix head to point at: the red head 5e3e3f2 was
    // cancelled by the workflow's `cancel-in-progress` when the fix was pushed, so that head never
    // produced a verdict and its log carries no measurement at all. Removing the one class the fix added
    // brings the defect back, and measuring it here means the case proves it can fail every time it runs
    // rather than once, in a log nobody reads again.
    const mutation = await page.evaluate(() => {
      const measure = () => {
        const list = document.querySelector<HTMLElement>('[role="tablist"]')!;
        const box = list.getBoundingClientRect();
        const outside = [...list.querySelectorAll<HTMLElement>('[role="tab"]')]
          .filter((tab) => {
            const rect = tab.getBoundingClientRect();
            return rect.left < box.left - 0.5 || rect.right > box.right + 0.5;
          })
          .map((tab) => (tab.textContent ?? "").trim().slice(0, 20));
        return { scrollWidth: list.scrollWidth, clientWidth: list.clientWidth, outside };
      };
      const list = document.querySelector<HTMLElement>('[role="tablist"]')!;
      const hadWrap = list.classList.contains("flex-wrap");
      list.classList.remove("flex-wrap");
      // The mutation has to have taken effect, or the reading below proves nothing.
      const applied = hadWrap && !list.classList.contains("flex-wrap");
      const mutated = measure();
      list.classList.add("flex-wrap");
      const restored = list.classList.contains("flex-wrap");
      return { applied, restored, mutated, restoredReading: measure() };
    });
    console.log(
      "group tabs without the wrap",
      JSON.stringify({
        locale,
        hadWrapApplied: mutation.applied,
        withoutWrap: mutation.mutated,
        withWrap: mutation.restoredReading,
      })
    );
    expect(
      mutation.applied,
      "removing flex-wrap did not change the class list, so the mutated reading below proves nothing"
    ).toBe(true);
    expect(mutation.restored, "flex-wrap was not restored, so the page is left in the mutated state").toBe(true);
    expect(
      mutation.mutated.outside.length,
      `with flex-wrap removed the strip still had no tab outside its box (scrollWidth ${mutation.mutated.scrollWidth}, clientWidth ${mutation.mutated.clientWidth}), so this case cannot detect the defect it exists for`
    ).toBeGreaterThan(0);
    expect(
      mutation.restoredReading.outside,
      `with flex-wrap restored a tab is still outside the box (scrollWidth ${mutation.restoredReading.scrollWidth}, clientWidth ${mutation.restoredReading.clientWidth})`
    ).toEqual([]);
  });
}
