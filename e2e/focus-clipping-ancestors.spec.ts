import { test, expect, type Page } from "@playwright/test";

// #379 follow-up: the focus indicator inside a clipping ancestor.
//
// The cascade sweep measures what is painted in the 8px band around a focused control, and it covers
// the signed-out surfaces. This is the other half of the same subject, on the surfaces behind a
// session: a ring painted outside the control's border box is cut off by the nearest ancestor whose
// computed `overflow` is not `visible`. The control keeps its colour and loses its indicator, and no
// style test can see it, because the CSS is correct.
//
// The assertion is geometric rather than pixel-based, and deliberately so: it names the ancestor that
// clips. "The ring on <button> is painted outside div.overflow-hidden" tells a person where to look;
// "3:1 not met" does not.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page) {
  await page.goto("/en/login");
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

/** A real group page: the href ends in a uuid, not in one of the fixed children of that path. */
// The id shape, not an exclusion list: a group's href is `/dashboard/groups/<uuid>` and the two fixed
// children of that path are not uuids. The match allows a query, a hash or a trailing segment, because
// the first version anchored on the end of the string and found nothing - the links render absolute.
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

interface Clipping {
  tag: string;
  classes: string;
  box: { left: number; right: number; top: number; bottom: number };
}

interface IndicatorReading {
  label: string;
  box: { left: number; right: number; top: number; bottom: number };
  band: { left: number; right: number; top: number; bottom: number };
  indicator: string;
  clippers: Clipping[];
}

/**
 * Where the indicator is painted, and what can cut it off. The band is the control's box grown by the
 * outline's width plus its offset - that is the paint the browser draws outside the box. A ring drawn
 * with `box-shadow: inset` paints inside and needs no band; one drawn with `ring-inset` is the same.
 */
async function readIndicator(page: Page): Promise<IndicatorReading> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) throw new Error("nothing is focused, so there is nothing to measure");
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const width = parseFloat(style.outlineWidth) || 0;
    const offset = parseFloat(style.outlineOffset) || 0;
    const outside = style.outlineStyle === "none" ? 0 : width + offset;
    const inset = style.boxShadow !== "none" && style.boxShadow.includes("inset");

    const clippers: Clipping[] = [];
    for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
      const computed = getComputedStyle(ancestor);
      const clips =
        computed.overflow !== "visible" || computed.overflowX !== "visible" || computed.overflowY !== "visible";
      if (!clips) continue;
      const box = ancestor.getBoundingClientRect();
      clippers.push({
        tag: ancestor.tagName.toLowerCase(),
        classes: typeof ancestor.className === "string" ? ancestor.className.slice(0, 120) : "",
        box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
      });
    }

    const label =
      element.getAttribute("aria-label") ??
      (element.textContent ?? "").trim().slice(0, 40) ??
      element.tagName.toLowerCase();

    return {
      label,
      box: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      band: {
        left: rect.left - outside,
        right: rect.right + outside,
        top: rect.top - outside,
        bottom: rect.bottom + outside,
      },
      indicator: `outline ${style.outlineStyle} ${width}px offset ${offset}px${inset ? ", inset shadow" : ""}`,
      clippers,
    };
  });
}

/** The first clipping ancestor whose box the band escapes, or null when the indicator is contained. */
function clippedBy(reading: IndicatorReading): Clipping | null {
  const epsilon = 0.5;
  for (const clipper of reading.clippers) {
    const escapes =
      reading.band.left < clipper.box.left - epsilon ||
      reading.band.right > clipper.box.right + epsilon ||
      reading.band.top < clipper.box.top - epsilon ||
      reading.band.bottom > clipper.box.bottom + epsilon;
    if (escapes) return clipper;
  }
  return null;
}

test.describe("#379 the focus indicator inside a clipping ancestor", () => {
  test("an export menu item's indicator is not cut off by the menu's overflow", async ({ page }) => {
    await signIn(page);
    await openFirstGroup(page);

    // Opened and entered by keyboard on purpose: `:focus-visible` is what paints the indicator, and a
    // programmatic focus after a mouse click does not match it in Chromium - the case would then fail
    // for having no indicator rather than for having a clipped one.
    const trigger = page.getByRole("button", { name: "Export" }).first();
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[role="menuitem"]').first(), "the export menu did not open").toBeVisible({
      timeout: 15_000,
    });
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute("role")),
      "Tab did not land on a menu item, so the case is not measuring the menu"
    ).toBe("menuitem");

    const reading = await readIndicator(page);
    expect(reading.clippers.length, "no clipping ancestor found above the menu item, so the case is measuring nothing").toBeGreaterThan(0);
    expect(
      reading.indicator,
      "the menu item has no indicator at all, so clipping is not what is wrong with it"
    ).not.toBe("outline none 0px offset 0px");

    const clipper = clippedBy(reading);
    expect(
      clipper,
      clipper === null
        ? ""
        : `the ring on <${reading.label}> is painted outside <${clipper.tag} class="${clipper.classes}">, which clips it: band [${reading.band.left.toFixed(1)}, ${reading.band.right.toFixed(1)}] x [${reading.band.top.toFixed(1)}, ${reading.band.bottom.toFixed(1)}] against the ancestor's [${clipper.box.left.toFixed(1)}, ${clipper.box.right.toFixed(1)}] x [${clipper.box.top.toFixed(1)}, ${clipper.box.bottom.toFixed(1)}]`
    ).toBeNull();
  });
});
