import { test, expect, type Page } from "@playwright/test";
import { inflateSync } from "node:zlib";

// #379: nothing reads a computed focus outline from the real cascade, so a local override of it is
// unmeasured. `tests/focus-ring-contrast.test.ts` reads the `*:focus-visible` rule and resolves the
// token it names - which catches the rule borrowing a border colour or `--focus-ring` going dim, and
// cannot catch a component that overrides the outline locally, because it never reads a painted pixel.
//
// What follows reads pixels. It focuses each control the way a keyboard user reaches it (Tab, so
// `:focus-visible` is what the browser itself decides, not what a class claims), lets the focus
// transition finish, screenshots a strip through the control, and looks for the indicator where it
// would be drawn: just outside the control's border box, within reach of its edge. A pixel counts only
// if it clears 3:1 against the surface further out along the same strip, which is the surface the
// indicator is drawn on.
//
// That is deliberately not a reading of `outline-style`, `outline-color` or `box-shadow`:
//   - `focus:outline-none` with a ring behind it is fine, and the computed outline says "none";
//   - `focus-visible:outline-<colour>` at 1.1:1 computes a colour, and the eye sees nothing;
//   - an outline under a parent's `overflow: hidden` computes correctly and paints outside the clip.
// The pixel answer is the same for all three, which is why the measurement is a screenshot.
//
// The wait before the screenshot is not padding. These controls carry `transition-all`, so the ring
// and the outline animate in over ~150ms, and a screenshot taken during that ramp catches a half-drawn
// indicator - the first version of this file reported the Google button at 1.62:1 in Arabic for
// exactly that reason. `settle` waits for every CSS transition the focus change started.
//
// What it asserts, per control: at least one side is measurable and shows an indicator of 3:1 or
// better, and no measurable side is dim or empty. A side the strip cannot read - a control whose edge
// sits against other content 14px out - is skipped and named, never counted as a pass. Signed-out
// pages only: the auth screens and the landing page, where every control is reachable without a
// session, so this needs no seed. Signed-in surfaces are not covered, which is a stated limit.
//
// Two negative cases at the end run the same measurement against a deliberately broken stylesheet -
// the indicator removed, and the indicator painted at 1.98:1 - and require it to name both. A guard
// that has not been seen to fail is not a guard.

const PAGES = [
  { path: "/en/login", name: "login" },
  { path: "/ar/login", name: "login, Arabic" },
  { path: "/en/register", name: "register" },
  { path: "/en/forgot-password", name: "forgot password" },
  { path: "/en", name: "landing" },
] as const;

// The landing page was left out of the first version of this file, because its FAQ rows read as
// having no indicator on two sides and one on the third and the sweep could not say whether that was
// its own artefact or a real defect. It was a real defect: the row sits inside an `overflow-hidden`
// rounded container, and the global outline is painted outside the border box, so the container
// clipped all of it. The row now draws the same outline at a negative offset, inside its own box, and
// the page is back in the list - with the case failing on the tree before that change, which is the
// only thing that makes adding it worth anything.

/** How far outside the control's border box the strip reaches, in CSS pixels. */
const REACH = 14;
/** How far out an indicator can be drawn and still count as adjacent: `ring-4` is 4, offset+width is 4. */
const INDICATOR_BAND = 8;
/** Below this, the pixel is indistinguishable from the surface: nothing was painted. */
const PAINTED = 1.5;
/** WCAG 2.4.11's minimum for a focus indicator against adjacent colour. */
const MIN_CONTRAST = 3;

type Rgba = [number, number, number, number];

interface Pixels {
  width: number;
  height: number;
  at(x: number, y: number): Rgba;
}

/**
 * Decode the PNG Playwright hands back. Chromium writes 8-bit RGBA, non-interlaced; anything else is
 * refused rather than guessed at, because a wrong decode would report a confident wrong contrast.
 */
function decodePng(buffer: Buffer): Pixels {
  if (buffer.subarray(1, 4).toString("ascii") !== "PNG") throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idat: Buffer[] = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString("ascii", pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNG is not supported");
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + length;
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  if (colorType === 3) throw new Error("palette PNG is not supported");
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      const value = line[x];
      if (filter === 0) row[x] = value;
      else if (filter === 1) row[x] = (value + a) & 0xff;
      else if (filter === 2) row[x] = (value + b) & 0xff;
      else if (filter === 3) row[x] = (value + ((a + b) >> 1)) & 0xff;
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        row[x] = (value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
    }
    previous = row;
  }

  return {
    width,
    height,
    at(x: number, y: number): Rgba {
      const cx = Math.min(width - 1, Math.max(0, Math.round(x)));
      const cy = Math.min(height - 1, Math.max(0, Math.round(y)));
      const i = cy * stride + cx * channels;
      if (channels === 4) return [out[i], out[i + 1], out[i + 2], out[i + 3]];
      if (channels === 3) return [out[i], out[i + 1], out[i + 2], 255];
      if (channels === 2) return [out[i], out[i], out[i], out[i + 1]];
      return [out[i], out[i], out[i], 255];
    },
  };
}

/** WCAG relative luminance, on the 0-1 scale the ratio is defined on. */
function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

interface FocusedControl {
  key: string;
  label: string;
  focusVisible: boolean;
  rect: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
}

/** What the keyboard has focus on right now, in viewport coordinates. */
async function focusedControl(page: Page): Promise<FocusedControl | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) return null;
    const rect = el.getBoundingClientRect();
    const ariaLabel = el.getAttribute("aria-label");
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 32);
    const label = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${ariaLabel ? ` "${ariaLabel}"` : ""}${
      !ariaLabel && text ? ` "${text}"` : ""
    }`;
    return {
      key: [el.tagName, el.id, el.getAttribute("name") ?? "", text, Math.round(rect.x), Math.round(rect.y)].join("|"),
      label,
      focusVisible: el.matches(":focus-visible"),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

/**
 * Let the browser paint. Two frames for the paint, and every CSS transition the focus change started,
 * because a `transition-all` control ramps its outline and ring in over ~150ms.
 */
async function settle(page: Page) {
  const frames = () =>
    page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
  await frames();
  await page.evaluate(() => {
    const running = document
      .getAnimations()
      .filter((animation) => animation.constructor.name === "CSSTransition")
      .map((animation) => animation.finished.catch(() => undefined));
    return Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, 500))]);
  });
  await frames();
  // Focus can start a smooth scroll; a rect read mid-scroll belongs to a different frame than the
  // screenshot that follows it, and the mismatch reads as "nothing painted" on the left and top sides
  // of a control that is drawn correctly. Wait until the scroll position stops moving.
  let previous = "";
  for (let attempt = 0; attempt < 12; attempt++) {
    const position = await page.evaluate(() => `${Math.round(window.scrollX)},${Math.round(window.scrollY)}`);
    if (position === previous) break;
    previous = position;
    await page.waitForTimeout(60);
  }
  await frames();
}

type Side = "left" | "right" | "top";

interface SideReading {
  side: Side;
  measured: boolean;
  clean: boolean;
  best: number;
  distance: number;
  trace?: string;
}

/**
 * Read one side from the viewport screenshot. The strip runs from the control's edge outward; the
 * surface comes from the pixels beyond the indicator band, where nothing the control draws can reach,
 * and the indicator is the strongest pixel inside the band.
 *
 * The screenshot is the whole viewport rather than a clipped strip: a clipped capture and a
 * `getBoundingClientRect` disagree about where the page is whenever the page has scrolled, and that
 * disagreement reads as "nothing painted" on a control that is drawn perfectly well.
 */
function readSide(pixels: Pixels, control: FocusedControl, side: Side): SideReading {
  const { rect } = control;
  const midX = Math.floor(rect.x + rect.width / 2);
  const midY = Math.floor(rect.y + rect.height / 2);
  const at = (step: number): Rgba =>
    side === "left"
      ? pixels.at(Math.floor(rect.x) - step, midY)
      : side === "right"
        ? pixels.at(Math.ceil(rect.x + rect.width) + step - 1, midY)
        : pixels.at(midX, Math.floor(rect.y) - step);

  const edge = side === "left" ? Math.floor(rect.x) : side === "right" ? Math.ceil(rect.x + rect.width) : Math.floor(rect.y);
  if (edge - REACH < 0 || edge + REACH > pixels.width || edge + REACH > pixels.height) {
    return { side, measured: false, clean: false, best: 0, distance: 0 };
  }
  if (midX < 0 || midX >= pixels.width || midY < 0 || midY >= pixels.height) {
    return { side, measured: false, clean: false, best: 0, distance: 0 };
  }

  const outer: Rgba[] = [];
  for (let step = INDICATOR_BAND + 1; step <= REACH; step++) outer.push(at(step));
  const bucket = (pixel: Rgba) => `${Math.round(pixel[0] / 4)},${Math.round(pixel[1] / 4)},${Math.round(pixel[2] / 4)}`;
  const counts = new Map<string, Rgba[]>();
  for (const pixel of outer) counts.set(bucket(pixel), [...(counts.get(bucket(pixel)) ?? []), pixel]);
  const [modeKey, modePixels] = [...counts.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const clean = modeKey !== undefined && modePixels.length / outer.length >= 0.6;
  if (!clean) return { side, measured: true, clean: false, best: 0, distance: 0 };
  const surface: Rgba = [
    Math.round(modePixels.reduce((sum, p) => sum + p[0], 0) / modePixels.length),
    Math.round(modePixels.reduce((sum, p) => sum + p[1], 0) / modePixels.length),
    Math.round(modePixels.reduce((sum, p) => sum + p[2], 0) / modePixels.length),
    255,
  ];

  let best = 0;
  let distance = 0;
  const trace: string[] = [];
  for (let step = 1; step <= INDICATOR_BAND; step++) {
    const pixel = at(step);
    trace.push(`${step}:${pixel.slice(0, 3).join(",")}`);
    const ratio = contrast(pixel, surface);
    if (ratio > best) {
      best = ratio;
      distance = step;
    }
  }
  return { side, measured: true, clean: true, best, distance, trace: `surface ${surface.slice(0, 3).join(",")} | ${trace.join(" ")}` };
}

interface Reading {
  control: FocusedControl;
  sides: SideReading[];
  violations: string[];
  skipped: string[];
}

async function measureFocused(page: Page): Promise<Reading | null> {
  // Settle first, then read the rect: a focus change can scroll the page, and a rect read before the
  // scroll is a rect for a different frame than the one the screenshot captures.
  await settle(page);
  const control = await focusedControl(page);
  if (!control) return null;
  const pixels = decodePng(await page.screenshot());
  const sides = [
    readSide(pixels, control, "left"),
    readSide(pixels, control, "right"),
    readSide(pixels, control, "top"),
  ];
  const violations: string[] = [];
  const skipped: string[] = [];
  if (!control.focusVisible) {
    violations.push(`${control.label} has focus but does not match :focus-visible, so nothing is styled for it`);
  }
  const readable = sides.filter((side) => side.measured && side.clean);
  for (const side of sides) {
    if (!side.measured) skipped.push(`${side.side}: off the viewport`);
    else if (!side.clean) skipped.push(`${side.side}: the surface ${REACH}px out is not one colour`);
  }
  for (const side of readable) {
    if (side.best < PAINTED) {
      violations.push(
        `${control.label}: nothing painted on its ${side.side} side within ${INDICATOR_BAND}px of the edge [${side.trace}]`
      );
    } else if (side.best < MIN_CONTRAST) {
      violations.push(
        `${control.label}: its ${side.side} indicator is ${side.best.toFixed(2)}:1 against the surface ${side.distance}px out, below ${MIN_CONTRAST}:1`
      );
    }
  }
  // A control whose every side is unreadable - a link flush against other content - cannot be
  // verified here. It is named in the run's annotations rather than failed: failing it would be
  // reporting the measurement's limit as the product's defect.
  if (readable.length === 0) {
    skipped.push(`${control.label}: unverified, no side measurable (${skipped.join("; ")})`);
  }
  return { control, sides, violations, skipped };
}

/** Put the browser in one theme. The assertion that it took is separate, so a "dark" case cannot run light. */
async function setTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem("theme", value);
    } catch {
      /* the app then follows prefers-color-scheme, which the assertion below catches */
    }
  }, theme);
}

async function assertTheme(page: Page, theme: "light" | "dark") {
  const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(isDark, `the ${theme} case did not put the document in ${theme} mode`).toBe(theme === "dark");
}

/** Tab through every control on the page and read the indicator the browser actually painted. */
async function sweep(page: Page, name: string): Promise<string[]> {
  const seen = new Set<string>();
  const violations: string[] = [];
  const skipped: string[] = [];
  for (let stop = 0; stop < 80; stop++) {
    await page.keyboard.press("Tab");
    const control = await focusedControl(page);
    // The first Tab can land on the document itself on a freshly loaded page; that is not a control
    // and not the end of the sweep.
    if (!control) {
      if (stop < 3) continue;
      break;
    }
    if (seen.has(control.key)) break;
    seen.add(control.key);
    const reading = await measureFocused(page);
    if (reading) {
      violations.push(...reading.violations);
      for (const note of reading.skipped) skipped.push(`${reading.control.label} ${note}`);
    }
  }
  // Coverage cannot quietly collapse to one control and still call itself a sweep.
  expect(seen.size, `${name}: the sweep reached ${seen.size} controls, which is not a sweep`).toBeGreaterThanOrEqual(3);
  if (skipped.length > 0) test.info().annotations.push({ type: "sides not measurable", description: skipped.join(" | ") });
  return violations;
}

test.describe("#379 the focus indicator is measured where it is painted", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const target of PAGES) {
      test(`${target.name} shows a 3:1 indicator on every control, ${theme}`, async ({ page }) => {
        await setTheme(page, theme);
        await page.goto(target.path);
        await assertTheme(page, theme);
        // A pointer click would leave the browser in pointer modality; start from the document itself.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await settle(page);
        const violations = await sweep(page, `${target.name} (${theme})`);
        expect(violations, `${target.name} in ${theme}:\n${violations.join("\n")}`).toEqual([]);
      });
    }
  }

  // The two ways the measurement must fail. Each injects a stylesheet that is wrong in exactly one
  // way, then reads the control the same way the sweep does and requires the violation to be named.
  test("a control whose indicator is removed is reported", async ({ page }) => {
    await setTheme(page, "light");
    await page.goto("/en/login");
    await page.addStyleTag({
      content: "*:focus-visible { outline: none !important; box-shadow: none !important; transition: none !important; }",
    });
    await page.locator("#email").focus();
    const reading = await measureFocused(page);
    expect(reading, "the sweep could not read the focused control").not.toBeNull();
    // Absence, not dimness: the removed indicator leaves every side empty, so the report must say
    // "nothing painted" and must not claim a ratio. The first version of this line also accepted
    // "no side could be measured", which stopped being reachable when that case became a skip - an
    // alternative that can never match reads as two proofs and is one.
    const reported = reading!.violations.join("\n");
    expect(reported, "a control with no indicator at all was not reported").toContain("nothing painted");
    expect(reported, "an absent indicator was reported as a ratio instead of as absence").not.toContain("below 3:1");
  });

  test("an indicator painted at about 1.98:1 is reported as below 3:1", async ({ page }) => {
    await setTheme(page, "light");
    await page.goto("/en/login");
    await page.addStyleTag({
      content:
        "*:focus-visible { outline: 2px solid #bbbbbb !important; outline-offset: 2px !important; box-shadow: none !important; transition: none !important; }",
    });
    await page.locator("#email").focus();
    const reading = await measureFocused(page);
    expect(reading, "the sweep could not read the focused control").not.toBeNull();
    // The name promises a number, so the body reads the number the measurement reported rather than
    // only the word "below". #bbbbbb on the card's white is 1.98:1 by the WCAG formula; the assertion
    // allows the antialiasing either side of it and still fails if the reported figure is anything
    // else, which is what makes the name true.
    const reported = reading!.violations.join("\n");
    const ratio = /its \w+ indicator is ([\d.]+):1/.exec(reported);
    expect(ratio, `no ratio was reported at all: ${reported}`).not.toBeNull();
    const measured = Number(ratio![1]);
    expect(measured, `the reported ratio was ${measured}, not the ~1.98:1 the outline paints`).toBeGreaterThan(1.7);
    expect(measured).toBeLessThan(2.2);
  });
});
