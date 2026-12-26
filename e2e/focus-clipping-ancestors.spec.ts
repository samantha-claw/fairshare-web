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
  // scrolls, and a link against the scroll box's edge has its ring cut. A case at the default viewport
  // would never scroll and would come back green while measuring nothing, which is why this shrinks the
  // window first and asserts that the container really overflows before it measures anything.
  test("a sidebar link's ring is not cut by the scroll container, at three scroll positions and after scroll-into-view", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 520 });
    await signIn(page);
    await page.goto("/en/dashboard");

    const aside = page.locator("aside").first();
    await aside.waitFor({ state: "visible", timeout: 45_000 });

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
    expect(box, "no aside on the dashboard").not.toBeNull();
    // The premise of the case: the aside is the scroll box. `visible` here would mean the ring has no
    // edge to be cut on, whatever the heights say.
    expect(box!.overflowY, "the aside is not a scroll container, so there is no scroll box to measure").not.toBe("visible");
    // The precondition, and a skip rather than a pass when it fails: without overflow there is no
    // scroll box edge for a ring to be cut on, so a green result would be a measurement of nothing.
    test.skip(
      box!.scrollHeight <= box!.clientHeight + 1,
      `the sidebar does not scroll at 1280x520 (scrollHeight ${box!.scrollHeight}, clientHeight ${box!.clientHeight}), so there is no scroll edge to measure against`
    );

    const positions = await page.evaluate(() => {
      const element = document.querySelector("aside")!;
      const max = element.scrollHeight - element.clientHeight;
      return [0, Math.round(max / 2), max];
    });

    for (const position of positions) {
      await page.evaluate((top) => {
        document.querySelector("aside")!.scrollTop = top;
      }, position);

      // The link nearest the scroll box's top edge that is still fully inside it: a link half scrolled
      // out is legitimately cut by the scroll box, and calling that a defect would be wrong. The
      // interesting one is the link whose whole box is visible and whose ring still reaches past the
      // edge, which happens once the container's own padding has scrolled away.
      //
      // `nav a`, not `a[href^="/dashboard"]`: the links render locale-prefixed (`/en/dashboard`), so the
      // prefix selector matched nothing and the first version of this case failed on its own selection
      // at scroll position 0. The sidebar file already warns about this shape for the group links.
      const target = await page.evaluate(() => {
        const element = document.querySelector("aside")!;
        const bounds = element.getBoundingClientRect();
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
        const rect = nearestTop.getBoundingClientRect();
        return {
          text: (nearestTop.textContent ?? "").trim().slice(0, 30),
          inside: inside.length,
          total: links.length,
          gap: rect.top - bounds.top,
        };
      });
      expect(
        target,
        `no nav link fully inside the scroll box at scroll position ${position} (${positions.length} positions tried)`
      ).not.toBeNull();

      // Programmatic focus is enough here: an anchor matches `:focus-visible` in Chromium however it is
      // focused, unlike a button after a click.
      await page.evaluate(() => {
        const link = document.querySelector("[data-ring-target]");
        (link as HTMLElement | null)?.focus();
      });

      const reading = await readIndicator(page);
      expect(
        indicatorIsPainted(reading),
        `the sidebar link "${target!.text}" paints no indicator at scroll position ${position} (outline ${reading.outline.style} ${reading.outline.width}px offset ${reading.outline.offset}px)`
      ).toBe(true);
      // The case is about the aside's scroll box, so the nearest clipping ancestor has to be the aside.
      // If it is something else, the numbers below would describe a different box than the one this
      // test is named for, and that is worth failing on rather than logging.
      const nearest = reading.clippers[0];
      expect(
        nearest?.tag,
        `the nearest clipping ancestor of the sidebar link is <${nearest?.tag ?? "none"}>, not the aside this case measures`
      ).toBe("aside");
      const clipper = clippedBy(reading);
      // The numbers, on every run and not only on a failure: a clean result here has to say how much
      // room there was, or the next reader cannot tell a measurement from a green tick.
      console.log(
        "sidebar ring",
        JSON.stringify({
          position,
          link: target!.text,
          insideLinks: target!.inside,
          navLinks: target!.total,
          gapFromBoxTop: Number(target!.gap.toFixed(1)),
          bandAboveBoxTop: Number((reading.band.top - nearest!.box.top).toFixed(1)),
          clipper: clipper === null ? null : clipper.tag,
        })
      );
      expect(
        clipper,
        clipper === null
          ? ""
          : `the ring on the sidebar link "${target!.text}" is painted outside <${clipper.tag} class="${clipper.classes}"> (overflow ${clipper.overflow.overflow}, overflow-x ${clipper.overflow.x}, overflow-y ${clipper.overflow.y}) at scroll position ${position}: band [${reading.band.top.toFixed(1)}, ${reading.band.bottom.toFixed(1)}] against the ancestor's [${clipper.box.top.toFixed(1)}, ${clipper.box.bottom.toFixed(1)}]`
      ).toBeNull();

      await page.evaluate(() => document.querySelector("[data-ring-target]")?.removeAttribute("data-ring-target"));
    }

    // The state a keyboard user actually reaches, and the loop above cannot: focus scrolls an element
    // into view by the smallest amount that shows its border box, so the browser parks it flush against
    // the scroll box's edge - the one offset where a ring painted outside the box has nowhere to go.
    //
    // The first run of this case used the first nav link for this and failed its own precondition: at
    // 1280x520 the aside overflows by 78px and all seven nav links stay fully inside at every scroll
    // offset, so the nav never reaches the edge (the loop logs the closest approach). The link that
    // does is the logo, which sits above the box once the aside is scrolled to its end.
    const parked = await page.evaluate(() => {
      const element = document.querySelector("aside")!;
      element.scrollTop = element.scrollHeight - element.clientHeight;
      const logo = element.querySelector("a");
      if (logo === null) return null;
      logo.setAttribute("data-ring-target", "");
      const bounds = element.getBoundingClientRect();
      const rect = logo.getBoundingClientRect();
      return {
        text: (logo.textContent ?? "").trim().slice(0, 30),
        scrollTopBefore: element.scrollTop,
        aboveTheBox: rect.bottom <= bounds.top,
      };
    });
    expect(parked, "no anchor in the aside to focus for the scroll-into-view measurement").not.toBeNull();
    // If it is not above the box, focus scrolls nothing and this would be a second reading of a state
    // the loop already covered - a pass that measures nothing.
    expect(
      parked!.aboveTheBox,
      `the aside's first link is still inside the box at the bottom of the scroll (scrollTop ${parked!.scrollTopBefore}), so focus has nothing to scroll and this measurement would measure nothing`
    ).toBe(true);

    await page.evaluate(() => {
      (document.querySelector("[data-ring-target]") as HTMLElement | null)?.focus();
    });

    const after = await page.evaluate(() => {
      const element = document.querySelector("aside")!;
      const link = document.querySelector("[data-ring-target]")!;
      const bounds = element.getBoundingClientRect();
      const rect = link.getBoundingClientRect();
      return { scrollTop: element.scrollTop, gap: rect.top - bounds.top };
    });
    expect(
      after.scrollTop,
      `focus did not scroll the sidebar at all (scrollTop ${after.scrollTop} after focusing a link that was above the box at ${parked!.scrollTopBefore})`
    ).toBeLessThan(parked!.scrollTopBefore);

    const parkedReading = await readIndicator(page);
    const parkedNearest = parkedReading.clippers[0];
    expect(
      parkedNearest?.tag,
      `the nearest clipping ancestor after scroll-into-view is <${parkedNearest?.tag ?? "none"}>, not the aside this case measures`
    ).toBe("aside");
    const parkedClipper = clippedBy(parkedReading);
    console.log(
      "sidebar ring scroll-into-view",
      JSON.stringify({
        link: parked!.text,
        scrollTopBefore: Number(parked!.scrollTopBefore.toFixed(1)),
        scrollTopAfter: Number(after.scrollTop.toFixed(1)),
        gapFromBoxTop: Number(after.gap.toFixed(1)),
        bandAboveBoxTop: Number((parkedReading.band.top - parkedNearest!.box.top).toFixed(1)),
        clipper: parkedClipper === null ? null : parkedClipper.tag,
      })
    );
    expect(
      parkedClipper,
      parkedClipper === null
        ? ""
        : `after focus scrolled the sidebar link "${parked!.text}" into view, its ring is painted outside <${parkedClipper.tag} class="${parkedClipper.classes}"> (overflow ${parkedClipper.overflow.overflow}, overflow-x ${parkedClipper.overflow.x}, overflow-y ${parkedClipper.overflow.y}): band [${parkedReading.band.top.toFixed(1)}, ${parkedReading.band.bottom.toFixed(1)}] against the ancestor's [${parkedClipper.box.top.toFixed(1)}, ${parkedClipper.box.bottom.toFixed(1)}], link top ${after.gap.toFixed(1)}px below the box top`
    ).toBeNull();
  });
});
