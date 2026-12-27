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

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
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

async function openFirstGroup(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/dashboard`);
  // The hrefs, not a visible element: at 390px the sidebar is `hidden md:flex`, so the first anchor matching
  // `/dashboard/groups/` is the sidebar's archived entry and it never becomes visible. This helper was
  // written for desktop widths and every case but the split-row one still runs at one; waiting on visibility
  // made it silently unusable at a phone width, which is where the split row has to be measured.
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

interface Clipping {
  tag: string;
  classes: string;
  /** The reason this ancestor clips: the computed values, not a class name that may or may not set them. */
  overflow: { overflow: string; x: string; y: string };
  box: { left: number; right: number; top: number; bottom: number };
}

interface IndicatorReading {
  label: string;
  box: { left: number; right: number; top: number; bottom: number };
  band: { left: number; right: number; top: number; bottom: number };
  outline: { style: string; width: number; offset: number };
  insetShadow: boolean;
  clippers: Clipping[];
}

/**
 * Whether the control paints any indicator at all, judged on the properties rather than on a composed
 * string. A string comparison against one known-empty reading passes on a control whose `outline-style`
 * is `none` but whose width or offset is non-zero - and then the clip check passes silently on a control
 * with no indicator, which is the outcome this file exists to catch.
 */
function indicatorIsPainted(reading: IndicatorReading): boolean {
  // The inset-shadow branch is kept for one live surface: #712's FAQ row, which paints its ring with
  // `focus-visible:ring-2 ring-inset`, a box-shadow. The menu rule that motivated this file no longer
  // uses one - it is an outline at a negative offset - so if the FAQ row ever moves to an outline, this
  // branch is dead code and should go with it rather than outlive its only user.
  if (reading.insetShadow) return true;
  // Width, not width plus offset: an outline drawn at a negative offset is painted inside the box and
  // is still an indicator. Judging it by the band alone would call a visible ring "no indicator", which
  // is how this read after the menu rule moved to `outline-offset: -2px`.
  return reading.outline.style !== "none" && reading.outline.width > 0;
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
    // A negative offset draws the outline inside the border box, so it adds nothing to the band. The
    // band is what the paint reaches beyond the box, never less than zero.
    const outside = style.outlineStyle === "none" ? 0 : Math.max(0, width + offset);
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
        overflow: { overflow: computed.overflow, x: computed.overflowX, y: computed.overflowY },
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
      outline: { style: style.outlineStyle, width, offset },
      insetShadow: inset,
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

interface SidebarReading {
  height: number;
  scrollHeight: number;
  clientHeight: number;
  measurements: { where: string; link: string; gap: number; bandAbove: number; clipper: Clipping | null }[];
}

/**
 * Measure the sidebar's focus indicator at one viewport height: the link nearest the scroll box's top
 * edge that is fully inside it, at the top, the middle and the end of the scroll, then the aside's
 * first link after focus has scrolled it back into view. Returns the numbers; the caller decides what
 * they mean, so the same helper serves the two-height case and the sweep over heights.
 */
async function measureSidebar(page: Page, height: number): Promise<SidebarReading> {
  await page.setViewportSize({ width: 1280, height });
  // Two frames, so the resize has been laid out before anything is read.
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  );

  const box = await page.evaluate(() => {
    const element = document.querySelector("aside");
    if (element === null) return null;
    const style = getComputedStyle(element);
    return {
      overflowY: style.overflowY,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    };
  });
  expect(box, `no aside on the dashboard at ${height}px`).not.toBeNull();
  // The premise: the aside is the scroll box. `visible` here would mean the ring has no edge to be cut
  // on, whatever the heights say.
  expect(box!.overflowY, `at ${height}px the aside is not a scroll container, so there is no scroll box`).not.toBe(
    "visible"
  );
  // No overflow means no edge, so there is nothing to measure. The caller decides whether that is a
  // skip or a row in a table; it is never a pass.
  if (box!.scrollHeight <= box!.clientHeight + 1) {
    return { height, scrollHeight: box!.scrollHeight, clientHeight: box!.clientHeight, measurements: [] };
  }

  const positions = await page.evaluate(() => {
    const element = document.querySelector("aside")!;
    const max = element.scrollHeight - element.clientHeight;
    return [0, Math.round(max / 2), max];
  });

  const measurements: SidebarReading["measurements"] = [];
  const record = async (where: string, link: string, gap: number) => {
    const reading = await readIndicator(page);
    expect(
      indicatorIsPainted(reading),
      `at ${height}px, ${where}: the sidebar link "${link}" paints no indicator at all (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px)`
    ).toBe(true);
    // The case is about the aside's scroll box, so the nearest clipping ancestor has to be the aside.
    // Anything else would describe a different box than the one this case is named for.
    const nearest = reading.clippers[0];
    expect(
      nearest?.tag,
      `at ${height}px, ${where}: the nearest clipping ancestor of the sidebar link is <${nearest?.tag ?? "none"}>, not the aside this case measures`
    ).toBe("aside");
    measurements.push({
      where,
      link,
      gap,
      bandAbove: reading.band.top - nearest!.box.top,
      clipper: clippedBy(reading),
    });
  };

  for (const position of positions) {
    const target = await page.evaluate((top) => {
      const element = document.querySelector("aside")!;
      element.scrollTop = top;
      const bounds = element.getBoundingClientRect();
      // `nav a`, not an href prefix: the links render locale-prefixed (`/en/dashboard`), so a prefix
      // selector matches nothing. Only links fully inside the box count - a link half scrolled out is
      // legitimately cut by the scroll box, and calling that a defect would be wrong.
      const links = [...element.querySelectorAll("nav a")];
      const inside = links.filter((link) => {
        const rect = link.getBoundingClientRect();
        return rect.top >= bounds.top - 0.5 && rect.bottom <= bounds.bottom + 0.5;
      });
      if (inside.length === 0) return null;
      const nearestTop = inside.reduce((best, link) =>
        link.getBoundingClientRect().top < best.getBoundingClientRect().top ? link : best
      );
      nearestTop.setAttribute("data-ring-target", "");
      return {
        text: (nearestTop.textContent ?? "").trim().slice(0, 30),
        gap: nearestTop.getBoundingClientRect().top - bounds.top,
      };
    }, position);
    expect(
      target,
      `at ${height}px, scroll position ${position}: no nav link is fully inside the scroll box, so there is no edge link to measure`
    ).not.toBeNull();

    // Programmatic focus is enough: an anchor matches `:focus-visible` in Chromium however it is
    // focused, unlike a button after a click.
    await page.evaluate(() => {
      (document.querySelector("[data-ring-target]") as HTMLElement | null)?.focus();
    });
    await record(`scroll ${position}`, target!.text, target!.gap);
    await page.evaluate(() => document.querySelector("[data-ring-target]")?.removeAttribute("data-ring-target"));
  }

  // The same state, deterministically: scroll so the first nav link's top sits exactly on the box's top
  // edge. That is where a ring painted outside the box is cut by its own width, and it is not exotic -
  // any user who scrolls can stop here, and three sampled offsets only land on it by luck (the sweep
  // below found it at 420 and missed it at 440). Not every height can reach it: the offset has to be
  // within the scrollable range, so at 520 the maximum scroll is 78px and the link's offset is 89px.
  const flush = await page.evaluate(() => {
    const element = document.querySelector("aside")!;
    const first = element.querySelector("nav a");
    if (first === null) return null;
    const bounds = element.getBoundingClientRect();
    const offset = first.getBoundingClientRect().top - bounds.top + element.scrollTop;
    element.scrollTop = offset;
    first.setAttribute("data-ring-target", "");
    return {
      text: (first.textContent ?? "").trim().slice(0, 30),
      reachable: element.scrollTop > offset - 0.5,
      gap: first.getBoundingClientRect().top - element.getBoundingClientRect().top,
    };
  });
  if (flush !== null && flush.reachable && Math.abs(flush.gap) < 0.5) {
    await page.evaluate(() => {
      (document.querySelector("[data-ring-target]") as HTMLElement | null)?.focus();
    });
    await record("flush with the edge", flush.text, flush.gap);
  }
  await page.evaluate(() => document.querySelector("[data-ring-target]")?.removeAttribute("data-ring-target"));

  // The state a keyboard user reaches, which the fixed positions only hit by luck: focus scrolls an
  // element into view by the smallest amount that shows it, and the browser's scroll-into-view respects
  // the container's padding - so whether a ring survives depends on how much padding is left once the
  // content has scrolled. The logo is the link that can sit above the box at the end of the scroll.
  const parked = await page.evaluate(() => {
    const element = document.querySelector("aside")!;
    element.scrollTop = element.scrollHeight - element.clientHeight;
    const logo = element.querySelector("a");
    if (logo === null) return null;
    logo.setAttribute("data-ring-target", "");
    const bounds = element.getBoundingClientRect();
    return {
      text: (logo.textContent ?? "").trim().slice(0, 30),
      scrollTopBefore: element.scrollTop,
      aboveTheBox: logo.getBoundingClientRect().bottom <= bounds.top,
    };
  });
  if (parked !== null && parked.aboveTheBox) {
    await page.evaluate(() => {
      (document.querySelector("[data-ring-target]") as HTMLElement | null)?.focus();
    });
    const after = await page.evaluate(() => {
      const element = document.querySelector("aside")!;
      const link = document.querySelector("[data-ring-target]")!;
      return {
        scrollTop: element.scrollTop,
        gap: link.getBoundingClientRect().top - element.getBoundingClientRect().top,
      };
    });
    // If focus scrolled nothing, this would be a second reading of a state the loop already covered.
    expect(
      after.scrollTop,
      `at ${height}px focus did not scroll the sidebar (scrollTop ${after.scrollTop}, was ${parked.scrollTopBefore})`
    ).toBeLessThan(parked.scrollTopBefore);
    await record("scroll-into-view", parked.text, after.gap);
  }
  await page.evaluate(() => document.querySelector("[data-ring-target]")?.removeAttribute("data-ring-target"));

  return { height, scrollHeight: box!.scrollHeight, clientHeight: box!.clientHeight, measurements };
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
      indicatorIsPainted(reading),
      `the menu item has no indicator at all, so clipping is not what is wrong with it (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px, inset shadow ${reading.insetShadow})`
    ).toBe(true);

    const clipper = clippedBy(reading);
    expect(
      clipper,
      clipper === null
        ? ""
        : `the ring on <${reading.label}> is painted outside <${clipper.tag} class="${clipper.classes}"> (overflow ${clipper.overflow.overflow}, overflow-x ${clipper.overflow.x}, overflow-y ${clipper.overflow.y}), which clips it: band [${reading.band.left.toFixed(1)}, ${reading.band.right.toFixed(1)}] x [${reading.band.top.toFixed(1)}, ${reading.band.bottom.toFixed(1)}] against the ancestor's [${clipper.box.left.toFixed(1)}, ${clipper.box.right.toFixed(1)}] x [${clipper.box.top.toFixed(1)}, ${clipper.box.bottom.toFixed(1)}]`
    ).toBeNull();
  });

  // A guard about a guard. The first version compared the reading against one known-empty string -
  // "outline none 0px offset 0px" - so a control with `outline-style: none` and a non-zero width read as
  // having an indicator, and the clip check then passed silently on a control with none at all. This
  // case builds exactly that control and requires the corrected assertion to say "no indicator".
  test("a control with no outline style and a non-zero width counts as having no indicator", async ({ page }) => {
    await signIn(page);
    await openFirstGroup(page);
    await page.getByRole("button", { name: "Export" }).first().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[role="menuitem"]').first(), "the export menu did not open").toBeVisible({
      timeout: 15_000,
    });
    await page.keyboard.press("Tab");
    await page.addStyleTag({
      content:
        '[role="menuitem"]:focus-visible { outline-style: none !important; outline-width: 4px !important; box-shadow: none !important; }',
    });

    const reading = await readIndicator(page);
    expect(
      indicatorIsPainted(reading),
      `a control with outline-style ${reading.outline.style} and width ${reading.outline.width}px was reported as having an indicator`
    ).toBe(false);
    expect(
      `outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px`,
      "the old composed-string check would have called this control painted"
    ).not.toBe("outline none 0px offset 0px");
  });

  // The two halves together pin both failure directions, and they are the reason the guard is split into
  // "is it painted" and "where does it reach". A guard about painting has to ask about painting, not
  // about geometry.
  test("an inset outline is painted even though it reaches nothing outside the box", async ({ page }) => {
    await signIn(page);
    await openFirstGroup(page);
    await page.getByRole("button", { name: "Export" }).first().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[role="menuitem"]').first(), "the export menu did not open").toBeVisible({
      timeout: 15_000,
    });
    await page.keyboard.press("Tab");
    // The real shape the fix uses, forced on rather than inherited, so this stays true if the rule moves.
    await page.addStyleTag({
      content:
        '[role="menuitem"]:focus-visible { outline: 2px solid var(--focus-ring) !important; outline-offset: -2px !important; box-shadow: none !important; }',
    });

    const reading = await readIndicator(page);
    expect(
      indicatorIsPainted(reading),
      `an inset outline (${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px) was reported as not painted`
    ).toBe(true);
    // And it reaches nothing outside the box, which is what makes the geometry-only question wrong.
    expect(reading.band.left, "an inset outline reported paint outside the box on the left").toBeCloseTo(reading.box.left, 1);
    expect(reading.band.right, "an inset outline reported paint outside the box on the right").toBeCloseTo(reading.box.right, 1);
  });

  // The next candidate from the inventory: the Radix dropdown on the groups page. It renders through a
  // portal, so the ancestor chain is not what the component tree suggests - which is why this measures
  // the live page rather than trusting the source. Two outcomes, both worth having: if an option takes
  // focus the clip check applies and runs; if the listbox keeps focus and options are only highlighted,
  // the ring question does not arise for them and the case records that instead of inventing a defect.
  test("a select option either takes focus, in which case its ring must not be clipped, or it does not", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/en/dashboard/groups");
    const trigger = page.locator('[role="combobox"]').first();
    await trigger.waitFor({ state: "visible", timeout: 45_000 });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const option = page.locator('[role="option"]').first();
    await expect(option, "the dropdown did not open").toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("ArrowDown");

    const model = await page.evaluate(() => {
      const active = document.activeElement;
      const first = document.querySelector('[role="option"]');
      // The ACTIVE option's style, not the first one's: the first option is not focused, so its outline
      // is `none` and logging it described a control nobody had focused. That mistake made this line
      // read "the option paints no outline" when the focused option was painting the global one.
      const style = active === null ? null : getComputedStyle(active);
      const chain: string[] = [];
      for (let node = first?.parentElement ?? null; node !== null; node = node.parentElement) {
        const computed = getComputedStyle(node);
        if (computed.overflow !== "visible" || computed.overflowX !== "visible" || computed.overflowY !== "visible") {
          chain.push(`${node.tagName.toLowerCase()}[overflow ${computed.overflow}/${computed.overflowX}/${computed.overflowY}]`);
        }
      }
      return {
        activeRole: active?.getAttribute("role") ?? null,
        activeTag: active?.tagName.toLowerCase() ?? null,
        // The role, not identity with the first option: ArrowDown moves focus to the *next* option, so
        // the first version compared the active element against an option that was never the focused
        // one and concluded that nothing held focus.
        optionIsActive: active?.getAttribute("role") === "option",
        optionOutline: style === null ? null : `${style.outlineStyle} ${style.outlineWidth} offset ${style.outlineOffset}`,
        clippers: chain,
      };
    });

    // Printed as well as annotated: the annotation only survives in the HTML report, and this job keeps
    // artifacts on failure only, so a passing run would carry the finding nowhere. The log line is what
    // makes the measurement readable from CI.
    // eslint-disable-next-line no-console
    console.log("select focus model", JSON.stringify(model));
    test.info().annotations.push({ type: "select focus model", description: JSON.stringify(model) });

    if (!model.optionIsActive) {
      // Nothing to clip: the options are highlighted, not focused, so no ring is painted on them. But a
      // `return` here reported the case as passed, which is a green tick for a measurement that never
      // ran - so this skips with the reason instead. The focus model is already in the log line above,
      // and the assertion below still catches the different defect of nothing holding focus at all.
      expect(
        model.activeRole,
        `neither an option nor the listbox holds focus (active: ${model.activeTag}[${model.activeRole}]), which is a different defect`
      ).toContain("listbox");
      test.skip(true, "no option took focus, so there is no ring to measure; the focus model is logged above");
    }

    const reading = await readIndicator(page);
    expect(
      indicatorIsPainted(reading),
      `an option takes focus but paints no indicator at all (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px)`
    ).toBe(true);
    const clipper = clippedBy(reading);
    expect(
      clipper,
      clipper === null
        ? ""
        : `the ring on the select option is painted outside <${clipper.tag} class="${clipper.classes}"> (overflow ${clipper.overflow.overflow}, overflow-x ${clipper.overflow.x}, overflow-y ${clipper.overflow.y})`
    ).toBeNull();
  });

  // The sidebar is the next site from the inventory: `md:overflow-y-auto` on the aside, with nav links
  // inside it. Horizontally the aside's `px-4` absorbs a 4px ring, so nothing is clipped there. The
  // interesting case is vertical and conditional - when the nav is taller than the viewport the aside
  // scrolls, its padding scrolls away with the content, and a link against the scroll box's edge has
  // its ring cut.
  //
  // One height is not enough. At 1280x520 the ring survives by 7px, and that 7px is not a designed
  // margin: it is the first nav link's offset (89px) minus the overflow (78px). Shrink the window and
  // the padding is gone, so this case measures the height that is clean and the height that is not. A
  // case that only tested the failing height could not show that a fix did not overreach.
  test("a sidebar link's ring is not cut by the scroll container, at 1280x520 and at 1280x440", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/en/dashboard");
    await page.locator("aside").first().waitFor({ state: "visible", timeout: 45_000 });

    for (const height of [520, 440]) {
      const reading = await measureSidebar(page, height);
      // Without overflow there is no scroll edge for a ring to be cut on, so a green result would be a
      // measurement of nothing. That is a skip with the numbers, not a pass.
      test.skip(
        reading.measurements.length === 0,
        `the sidebar does not scroll at 1280x${height} (scrollHeight ${reading.scrollHeight}, clientHeight ${reading.clientHeight}), so there is no scroll edge to measure against`
      );
      console.log(
        "sidebar ring",
        JSON.stringify({
          height,
          overflow: reading.scrollHeight - reading.clientHeight,
          measurements: reading.measurements.map((measurement) => ({
            where: measurement.where,
            link: measurement.link,
            gap: Number(measurement.gap.toFixed(1)),
            bandAbove: Number(measurement.bandAbove.toFixed(1)),
            clipper: measurement.clipper === null ? null : measurement.clipper.tag,
          })),
        })
      );
      for (const measurement of reading.measurements) {
        const clipper = measurement.clipper;
        expect(
          clipper,
          clipper === null
            ? ""
            : `at 1280x${height}, ${measurement.where}: the ring on the sidebar link "${measurement.link}" is painted outside <${clipper.tag} class="${clipper.classes}"> (overflow ${clipper.overflow.overflow}, overflow-x ${clipper.overflow.x}, overflow-y ${clipper.overflow.y}): the band's top is ${(-measurement.bandAbove).toFixed(1)}px past the ancestor's box top, the link's own top ${measurement.gap.toFixed(1)}px below it`
        ).toBeNull();
      }
    }
  });

  // Where it flips: the same measurement at a range of heights, reported as a table before it is judged,
  // so the answer is "clean above this height, clipped below" rather than a verdict on one window size.
  // The broadest clipper in the app: `dashboard-shell.tsx:155` is `<main class="... overflow-hidden">`
  // and `:165` is the page's own scroll container inside it. If a ring can be cut here it can be cut on
  // any signed-in control, which is why this site comes before the rest of the inventory.
  //
  // The scroll container has no padding of its own - the padding lives in each page - so whether a ring
  // survives depends on the page. Two edges, measured separately because they clip by different
  // mechanisms: the top by the container scrolling, the left by `<main>`'s own `overflow-hidden`. Kept as
  // two cases rather than one, so a skip on one edge cannot report a pass on the other.
  const openDashboard = async (page: Page) => {
    await page.setViewportSize({ width: 1280, height: 520 });
    await signIn(page);
    await page.goto("/en/dashboard");
    // The shell renders after the profile resolves, so the first evaluation after the navigation found no
    // `<main>` at all. Wait for it, and take the scroll container as `<main>`'s direct child rather than
    // the first div anywhere inside it - the header comes first.
    await page.locator("main").first().waitFor({ state: "visible", timeout: 45_000 });

    const readBox = () =>
      page.evaluate(() => {
        const scroller = document.querySelector("main > div") ?? null;
        if (scroller === null) return null;
        const style = getComputedStyle(scroller);
        return {
          overflowY: style.overflowY,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
        };
      });

    // The pre-wait reading, kept only for the record: it is what the container looked like before anything
    // was guaranteed to be on the page, and the 712/921 pair in this PR's history is two of these rather
    // than page-height variance. It is NOT what the assertion uses.
    const preWait = await readBox();
    expect(preWait, "no page scroll container inside <main> on the dashboard").not.toBeNull();
    expect(preWait!.overflowY, "the page container is not a scroll box, so there is no edge to measure").not.toBe(
      "visible"
    );

    // `<main>` is visible before the page's children have mounted. Wait for at least one focusable control
    // and fail with the count when it never arrives - a null must never reach a numeric matcher, and an
    // empty container must never be the thing a passing assertion is measured on.
    const CONTROLS = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const CONTROL_WAIT_MS = 15_000;
    await page
      .waitForFunction(
        (selector) => (document.querySelector("main > div")?.querySelectorAll(selector).length ?? 0) > 0,
        CONTROLS,
        { timeout: CONTROL_WAIT_MS }
      )
      .catch(() => undefined);
    const controls = await page.evaluate(
      (selector) => document.querySelector("main > div")?.querySelectorAll(selector).length ?? 0,
      CONTROLS
    );
    expect(
      controls,
      `the page container rendered no controls within ${CONTROL_WAIT_MS}ms (selector "${CONTROLS}"), so there is nothing on this page to measure`
    ).toBeGreaterThan(0);

    // The post-wait reading, and the one every assertion uses. Reading the geometry before the wait was the
    // third version of this case's guard problem: the guard moved, and what it measured did not.
    const box = await readBox();
    expect(box, "the page scroll container disappeared between the wait and the reading").not.toBeNull();
    console.log(
      "shell box",
      JSON.stringify({
        preWait: { ...preWait!, overflow: preWait!.scrollHeight - preWait!.clientHeight },
        postWait: { ...box!, overflow: box!.scrollHeight - box!.clientHeight },
        controls,
      })
    );
    return { ...box!, controls, preWait: preWait! };
  };

  test("the page container does not scroll inside the shell, so its top edge has no ring to cut", async ({ page }) => {
    const box = await openDashboard(page);
    // Not a skip. The container not scrolling is the structural fact that makes this clipper inert, and it
    // is the fact that stops being true the moment the shell stops growing with its content - a fixed-height
    // root would make the page scroll inside this box instead. Asserted, so the change is red on the day it
    // happens rather than skipping politely while a ring starts getting cut. If this fails, the work is to
    // measure the ring parked on the edge, the way the sidebar case does.
    expect(
      box.scrollHeight,
      `the page container now scrolls at 1280x520 (scrollHeight ${box.scrollHeight}, clientHeight ${box.clientHeight}, past the 1px tolerance), so the shell's top edge is live and a ring parked on it has to be measured`
    ).toBeLessThanOrEqual(box.clientHeight + 1);
  });

  test("no control sits flush against the page container's left edge, so the shell has nothing to clip there", async ({ page }) => {
    const box = await openDashboard(page);

    // The left edge is where `<main>`'s `overflow-hidden` would cut rather than the container's scroll.
    // A control only sits there when the page puts no horizontal padding around it, so when none does,
    // this says so with the nearest distance instead of passing.
    const atLeft = await page.evaluate(() => {
      const scroller = document.querySelector("main > div")!;
      const bounds = scroller.getBoundingClientRect();
      const controls = [...scroller.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
      const flush = controls.find((control) => {
        const rect = control.getBoundingClientRect();
        return Math.abs(rect.left - bounds.left) < 0.5 && rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      if (flush === undefined) {
        const gaps = controls.map((control) => control.getBoundingClientRect().left - bounds.left);
        return { found: false as const, nearest: gaps.length === 0 ? null : Number(Math.min(...gaps).toFixed(1)) };
      }
      flush.setAttribute("data-ring-target", "");
      return { found: true as const, label: (flush.textContent ?? "").trim().slice(0, 40), tag: flush.tagName.toLowerCase() };
    });
    console.log(
      "shell left edge",
      JSON.stringify({
        found: atLeft.found,
        nearest: atLeft.found ? 0 : atLeft.nearest,
        controls: box.controls,
      })
    );
    if (!atLeft.found) {
      // Nothing flush: the distance is the guard, and the case ends here. 8px is four times the ring's
      // width, and 49px is what it measures today. No fall-through from this branch into the measurement
      // below - the first version did that and called readIndicator with nothing focused.
      // A null distance means the control list was empty, which the wait in `openDashboard` exists to
      // prevent; it gets its own message so it can never reach the numeric matcher as a matcher error.
      expect(
        atLeft.nearest,
        `no distance was measurable at the page container's left edge (${box.controls} controls found), so this case measured nothing`
      ).not.toBeNull();
      expect(
        atLeft.nearest,
        `the nearest control is ${atLeft.nearest === null ? "not measurable - no controls in the container" : `${atLeft.nearest}px`} inside the page container's left edge, under the 8px this case requires before <main>'s overflow-hidden can cut a ring there`
      ).toBeGreaterThanOrEqual(8);
      return;
    }

    // Something flush: measure its ring, so a failure carries the geometry rather than a bare comparison.
    await page.evaluate(() => {
      (document.querySelector("[data-ring-target]") as HTMLElement | null)?.focus();
    });
    expect(
      await page.evaluate(() => document.activeElement?.hasAttribute("data-ring-target") ?? false),
      `the control <${atLeft.tag}> "${atLeft.label}" is flush against the container's left edge but could not be focused, so its ring is unmeasurable`
    ).toBe(true);
    const reading = await readIndicator(page);
    expect(
      indicatorIsPainted(reading),
      `the control <${atLeft.tag}> "${atLeft.label}" at the container's left edge paints no indicator (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px)`
    ).toBe(true);
    const clipper = clippedBy(reading);
    console.log(
      "shell ring",
      JSON.stringify({
        where: "left edge",
        control: `${atLeft.tag} ${atLeft.label}`,
        clipper: clipper === null ? null : `${clipper.tag}.${clipper.classes.slice(0, 40)}`,
      })
    );
    expect(
      clipper,
      clipper === null
        ? ""
        : `the ring on <${atLeft.tag}> "${atLeft.label}" is painted outside <${clipper.tag} class="${clipper.classes}"> (overflow ${clipper.overflow.overflow}, overflow-x ${clipper.overflow.x}, overflow-y ${clipper.overflow.y}) at the container's left edge: band left ${reading.band.left.toFixed(1)} against the ancestor's ${clipper.box.left.toFixed(1)}`
    ).toBeNull();
  });

  // The split-type row inside the expense modal: `split-selector.tsx:371` is
  // `flex gap-1 rounded-xl bg-surface-2 p-1 overflow-x-auto` with full-width buttons inside it. Two reasons
  // it is the likeliest of the four remaining sites to actually clip rather than confirm a premise:
  //
  //   1. `p-1` is 4px and the ring is 4px (2px at a 2px offset), so the slack is exactly zero - the same
  //      arithmetic that found the live defect in the sidebar at #716.
  //   2. it is `overflow-x-auto`, so at a narrow viewport it can scroll, and a button parked against the
  //      scrolled edge has the padding scrolled away entirely.
  //
  // The row is found by walking up from each button to its nearest clipping ancestor rather than by a
  // class selector, so the case does not depend on a class name that may change under it. The first
  // attempt at that walk took the group with the most buttons, which is the modal's own scroll box -
  // eleven category chips against the split row's four - so the case measured the body of the dialog
  // and reported a clip on a control that is not the subject. The discriminator is now a property of
  // the row rather than a count: the split-type buttons are the ones that stretch to fill it
  // (`flex-1` computes to `flex-grow: 1`), and among the boxes that hold such buttons the subject is
  // the tightest one, because that is where a ring meets padding with no slack.
  for (const locale of ["en", "ar"] as const) {
    test(`a split-type button's ring is not cut by the row it sits in (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await openFirstGroup(page, locale);
      // The actions live behind a toggle, not on the page: `page.tsx` renders them as `fabOptions` opened by
      // the action-menu button. Clicking "Add expense" directly waited 90s for a button that is not there.
      const menuToggle = page.getByRole("button", { name: /toggle action menu|تبديل قائمة الإجراءات/i }).first();
      await menuToggle.waitFor({ timeout: 45_000 });
      await menuToggle.click();
      const addExpense = page.getByRole("button", { name: /add expense|إضافة مصروف/i }).first();
      await addExpense.waitFor({ timeout: 45_000 });
      await addExpense.click();
      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ state: "visible", timeout: 45_000 });
      await page.locator("#expense-amount").waitFor({ state: "visible", timeout: 45_000 });

      // A keyboard press before the loop, so the browser's modality is "keyboard". Chromium matches
      // `:focus-visible` on a programmatically focused *anchor* regardless, but on a *button* it follows the
      // last interaction - and the modal was opened with two mouse clicks, so a focused split-type button
      // painted no outline at all and the case reported "paints no indicator" for a control that has one.
      // The ring this case is about only exists when the browser believes a keyboard put focus there.
      await page.keyboard.press("Tab");

      // Every button in the dialog that sits inside a clipping ancestor, grouped by that ancestor; the
      // row with the most of them is the split-type row.
      const row = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog === null) return null;
        const grouped = new Map<HTMLElement, HTMLElement[]>();
        for (const button of dialog.querySelectorAll<HTMLElement>('button[type="button"]')) {
          let ancestor: HTMLElement | null = button.parentElement;
          while (ancestor !== null && ancestor !== dialog) {
            const style = getComputedStyle(ancestor);
            if (style.overflowX !== "visible" || style.overflowY !== "visible") break;
            ancestor = ancestor.parentElement;
          }
          if (ancestor === null || ancestor === dialog) continue;
          const members = grouped.get(ancestor) ?? [];
          members.push(button);
          grouped.set(ancestor, members);
        }
        // The split-type buttons are the ones that stretch to fill their row. Only boxes holding such
        // buttons are candidates, and the tightest of those is the row itself rather than the dialog's
        // scroll box, which also holds stretched buttons but is the whole form.
        const candidates = [...grouped.entries()].filter(([, members]) =>
          members.every((button) => getComputedStyle(button).flexGrow === "1")
        );
        const best = candidates
          .map((entry) => {
            const rect = entry[0].getBoundingClientRect();
            return { entry, area: rect.width * rect.height };
          })
          .sort((a, b) => a.area - b.area)[0];
        if (best === undefined) return null;
        const [container, members] = best.entry;
        const style = getComputedStyle(container);
        const box = container.getBoundingClientRect();
        members.forEach((button, index) => button.setAttribute("data-row-button", String(index)));
        return {
          buttons: members.length,
          labels: members.map((button) => (button.textContent ?? "").trim().slice(0, 20)),
          container: `<${container.tagName.toLowerCase()} class="${container.className.slice(0, 80)}">`,
          overflowX: style.overflowX,
          scrollWidth: container.scrollWidth,
          clientWidth: container.clientWidth,
          paddingLeft: parseFloat(style.paddingLeft) || 0,
          box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        };
      });
      expect(row, "no row of buttons inside a clipping ancestor in the expense modal").not.toBeNull();
      // The premise: this is the scrollable split-type row, not some other grouped control.
      expect(row!.overflowX, `the row with the most buttons is not a horizontal scroll box (overflow-x ${row!.overflowX})`).not.toBe(
        "visible"
      );
      expect(row!.buttons, "the row holds fewer than the two buttons a split-type row has").toBeGreaterThanOrEqual(2);
      // The premise, second half: this is the split-type row, not the dialog's own scroll box. The row
      // stretches its buttons to fill it, so its padding is the only thing between a button's edge and
      // the clip - which is the arithmetic this site was picked for.
      expect(
        row!.paddingLeft,
        `the tightest box of stretched buttons has no padding of its own, so it is not the split row (${row!.buttons} buttons: ${row!.labels.join(" / ")}, class ${row!.container})`
      ).toBeGreaterThan(0);

      const slack: { index: number; label: string; slack: number; clipper: Clipping | null }[] = [];
      for (let index = 0; index < row!.buttons; index += 1) {
        await page.evaluate((i) => {
          (document.querySelector(`[data-row-button="${i}"]`) as HTMLElement | null)?.focus();
        }, index);
        const reading = await readIndicator(page);
        expect(
          indicatorIsPainted(reading),
          `split-type button ${index} paints no indicator (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px)`
        ).toBe(true);
        const nearest = reading.clippers[0];
        expect(
          reading.clippers.length,
          `split-type button ${index} has no clipping ancestor, so this case is measuring the wrong element`
        ).toBeGreaterThan(0);
        // Room left between the ring's paint and the ancestor's box, on the tightest side.
        const room = Math.min(
          reading.band.left - nearest!.box.left,
          nearest!.box.right - reading.band.right,
          reading.band.top - nearest!.box.top,
          nearest!.box.bottom - reading.band.bottom
        );
        slack.push({
          index,
          label: row!.labels[index] ?? `button ${index}`,
          slack: room,
          clipper: clippedBy(reading),
        });
      }

      console.log(
        "split row",
        JSON.stringify({
          locale,
          container: row!.container,
          buttons: row!.buttons,
          overflowX: row!.overflowX,
          scrollWidth: row!.scrollWidth,
          clientWidth: row!.clientWidth,
          paddingLeft: row!.paddingLeft,
          tightestRoom: Number(Math.min(...slack.map((entry) => entry.slack)).toFixed(1)),
          perButton: slack.map((entry) => ({ label: entry.label, room: Number(entry.slack.toFixed(1)) })),
        })
      );

      const clipped = slack.filter((entry) => entry.clipper !== null);
      expect(
        clipped.map(
          (entry) =>
            `${entry.label} outside <${entry.clipper!.tag} class="${entry.clipper!.classes}"> (overflow-x ${entry.clipper!.overflow.x}) with ${entry.slack.toFixed(1)}px of room`
        ),
        `a split-type button's ring is painted outside its row at 390px in ${locale}`
      ).toEqual([]);
    });
  }

  test("where the sidebar starts to clip: the room left at each viewport height", async ({ page }) => {
    await signIn(page);
    await page.goto("/en/dashboard");
    await page.locator("aside").first().waitFor({ state: "visible", timeout: 45_000 });

    const rows: { height: number; overflow: number | null; minBandAbove: number | null; clipped: string | null }[] = [];
    for (const height of [620, 580, 540, 520, 480, 460, 440, 420, 400]) {
      const reading = await measureSidebar(page, height);
      if (reading.measurements.length === 0) {
        rows.push({ height, overflow: null, minBandAbove: null, clipped: null });
        continue;
      }
      const clipped = reading.measurements.find((measurement) => measurement.clipper !== null) ?? null;
      rows.push({
        height,
        overflow: reading.scrollHeight - reading.clientHeight,
        minBandAbove: Math.min(...reading.measurements.map((measurement) => measurement.bandAbove)),
        clipped:
          clipped === null
            ? null
            : `${clipped.where} (${clipped.link}) painted outside <${clipped.clipper!.tag} class="${clipped.clipper!.classes}">, band top ${(-clipped.bandAbove).toFixed(1)}px past its box top`,
      });
    }

    console.log(
      "sidebar ring by height",
      JSON.stringify({
        rows: rows.map((row) => ({
          height: row.height,
          overflow: row.overflow,
          minBandAbove: row.minBandAbove === null ? null : Number(row.minBandAbove.toFixed(1)),
          clipped: row.clipped,
        })),
        clean: rows.filter((row) => row.overflow !== null && row.clipped === null).map((row) => row.height),
        clipping: rows.filter((row) => row.clipped !== null).map((row) => row.height),
      })
    );

    const clipping = rows.filter((row) => row.clipped !== null);
    expect(
      clipping.map((row) => `1280x${row.height} ${row.clipped}`),
      "the sidebar cuts a link's ring at these heights"
    ).toEqual([]);
  });
});
