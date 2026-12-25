"use client";

// #587: a Latin run inside the Arabic header was truncated from its own start, because
// `text-overflow: ellipsis` draws at the block's inline end - the physical left in an RTL paragraph -
// while the run's own end is the physical right. The heading therefore read "...T] header desc bidi",
// with the cut marked in front of the text it was meant to follow.
//
// `dir="auto"` would fix that, and #475 already declined it for this heading: it gives the whole
// heading the run's direction, which moves a Latin name to the left edge of the RTL layout. So the
// placement stays as it is and the cut is made here instead, against the run's own direction: the
// head of the string survives and the ellipsis lands after the last visible character.
//
// #597: that is right for a run in one script and wrong for a mixed one. `<bdi>` defaults to
// `dir="auto"`, so a name that starts in Latin is laid out left-to-right inside a right-to-left line:
// the name's first character lands at the far left of the header and the cut - which is at the
// string's logical end - lands at the far right, which is where an Arabic reader starts. Measured on
// the deployed build at 1280: heading 348-954, first character at 354, the ellipsis at 936-954, so
// the line read "...dots, Arabic, Latin fragment" for anyone entering it from the right.
//
// The rule is conditional, and only for a mixed run (#659; LEAD seq 1977, ruling at seq 1979). A run
// that holds both a strong RTL and a strong LTR character takes the *block's* direction, so a mixed
// name in the Arabic UI puts its first character at the block's start (measured at 947-954, the right
// edge) and its cut at the block's inline end (177-195, the left) - the end the line is read towards.
// Every other run keeps `dir="auto"`, which is already right for a string in one script: its own
// first strong character matches its content, so the run and the block cannot disagree about which
// end is which.
//
// Neither absolute rule is right, and both were tried. Always-auto is #597: a Latin-first mixed name
// resolves to LTR and puts its cut at the right edge in the Arabic UI, in front of the text it
// follows. Always-block mirrors it: the same mixed name in the English UI takes `rtl` and puts its
// cut at the left edge, where an English reader starts. Both absolute rules also moved cases that were
// never broken - a pure name in either script - which is why the condition narrowed to mixed.
//
// The pure-Latin name in the Arabic UI is the accepted cost and is not worked around: it holds no
// strong RTL character, so it takes `auto`, resolves to LTR and puts its cut at the right edge, which
// is where an Arabic reader starts. Mirroring it is the always-block defect above, so it stays, and it
// is pinned with its measured positions in the matrix in tests/group-name-bidi.test.tsx.
//
// `<bdi>` still isolates the run, so nothing about it leaks into the heading around it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { directionFor } from "@/lib/direction";
import { hasStrongLtr, hasStrongRtl } from "@/lib/text-direction";

/**
 * The widest prefix of `text` that fits `maxWidth` once an ellipsis is appended.
 *
 * Pure, and takes its measuring function as an argument, because jsdom has no layout and no canvas:
 * the unit tests measure with a stub and the component measures with the real font. Binary search
 * rather than a character budget, so the result follows the actual glyph widths instead of a guess.
 */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  measure: (candidate: string) => number,
  ellipsis = "…"
): string {
  if (maxWidth <= 0 || !text) return "";
  if (measure(text) <= maxWidth) return text;
  if (measure(ellipsis) > maxWidth) return "";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(text.slice(0, mid) + ellipsis) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low > 0 ? text.slice(0, low) + ellipsis : ellipsis;
}

/**
 * Marks the element the fit measures with. It is created imperatively and lives beside the React tree
 * rather than in it, so a measurement never writes into a node React owns (#595).
 */
export const MEASURER_ATTRIBUTE = "data-truncated-run-measurer";

/**
 * Every property that can change how wide a run lays out. The measurer copies these from the rendered
 * heading, so its width is the run's width rather than the canvas's approximation of it (#590).
 */
const METRIC_PROPERTIES = [
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "fontSize",
  "fontFamily",
  "letterSpacing",
  "wordSpacing",
  "fontStretch",
  "fontFeatureSettings",
  "fontKerning",
  "textTransform",
] as const;

/**
 * The measuring element: a `<bdi>`, the same element the run renders inside, laid out by the browser
 * off-screen. `white-space: pre` so a candidate keeps its spaces and never wraps, `visibility: hidden`
 * rather than `display: none` because a display-none node has no layout and measures zero.
 */
function createMeasurer(): HTMLElement {
  const measurer = document.createElement("bdi");
  measurer.setAttribute(MEASURER_ATTRIBUTE, "");
  // #612: `position: fixed` at the origin, not `absolute` at `left: -9999px`. Off to the left is
  // outside the document's scrollable area in an LTR page, but in an RTL one it adds that distance to
  // `documentElement.scrollWidth` - measured at 11279 against a 1280 viewport on the Arabic page, so
  // every Arabic heading made the whole page scrollable sideways. A fixed element is out of flow and
  // contributes nothing to the document's scrollable area in either direction.
  Object.assign(measurer.style, {
    position: "fixed",
    left: "0",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    // #611: `nowrap`, not `pre`. The heading is `whitespace-nowrap`, which collapses runs of spaces,
    // so a measurer that kept them reported a wider run than the page would render and cut a name
    // with a doubled space early. Measured in Chromium on a name carrying eleven doubled spaces:
    // 48.89px wider at 16px Arial and 61.13px at 20px, which is 4.44px per extra space at 16px. `nowrap`
    // collapses exactly as the heading does while still refusing to wrap.
    whiteSpace: "nowrap",
  });
  document.body.appendChild(measurer);
  return measurer;
}

function syncMeasurer(measurer: HTMLElement, from: CSSStyleDeclaration): void {
  for (const property of METRIC_PROPERTIES) {
    measurer.style[property] = from[property] ?? "";
  }
}

const pixels = (value: string | undefined): number => Number.parseFloat(value ?? "") || 0;

interface TruncatedRunProps {
  text: string;
  className?: string;
  children?: ReactNode;
}

/**
 * Renders `text` isolated in a `<bdi>`, cut to the element's own width with the ellipsis at the run's
 * end. Falls back to the full text when there is nothing to measure with - no canvas context or no
 * ResizeObserver, which is the jsdom case - so a test sees the string it put in.
 */
export function TruncatedRun({ text, className }: TruncatedRunProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  const [shown, setShown] = useState(text);
  // #659, LEAD's rule (seq 1979): the block's direction only for a run that mixes scripts, because
  // that is the only run whose own direction and the block's can disagree about where the cut goes.
  // `directionFor` is the one place a locale becomes a direction (#503), so the block half cannot
  // drift from the document's own `dir`; `auto` leaves a single-script run to decide for itself.
  const locale = useLocale();
  const dir: "rtl" | "ltr" | "auto" =
    hasStrongRtl(text) && hasStrongLtr(text) ? directionFor(locale) : "auto";

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    // #595: the measurement happens in a node of its own, beside React's tree. The rendered `<bdi>` is
    // never written to by this effect: the only thing that reaches it is a state change.
    const measurer = createMeasurer();

    // #590/#596/#599: the limit is the content box, and the thing measured is the run itself.
    //
    // The old instrument asked `scrollWidth <= clientWidth`, which is the padding box and is never
    // less than `clientWidth`, so it could not express "the run fits inside the content box" at all -
    // #599. It also had to verify with `scrollWidth` because canvas `measureText` is an approximation
    // of the layout's arithmetic rather than the same arithmetic - #590 - and that verification wrote
    // into the rendered `<bdi>` one character at a time - #595.
    //
    // Measuring a real element with the same font, in the box it has to fit, answers both at once: the
    // width is the browser's own, so nothing needs verifying afterwards, and the search is a binary
    // search over the string, so one fit costs a logarithmic number of layouts rather than one per
    // character.
    const fit = () => {
      const style = getComputedStyle(element);
      const contentBox =
        element.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight);
      // No layout to fit against: jsdom, or an element that is not being displayed. The run is shown
      // whole rather than cut against a box that does not exist.
      if (!(contentBox > 0)) {
        setShown(text);
        return;
      }
      syncMeasurer(measurer, style);
      setShown(
        truncateToWidth(text, contentBox, (candidate) => {
          measurer.textContent = candidate;
          return measurer.getBoundingClientRect().width;
        })
      );
    };

    fit();
    // The column changes width with the viewport and with the buttons beside it, so the cut is
    // recomputed on resize rather than only on mount.
    const observer = new ResizeObserver(fit);
    observer.observe(element);

    // A webfont that arrives after this first measurement leaves the cut computed from the fallback's
    // metrics, and a font swap does not necessarily change the box, so the observer above cannot see
    // it. Without this, the too-long string is then clipped by the heading's own `truncate` - the
    // browser's ellipsis at the block's inline end, which is the wrong-end marker this component
    // exists to remove, back on the first paint of every page load.
    let active = true;
    const refit = () => {
      if (active) fit();
    };
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    void fonts?.ready.then(refit).catch(() => undefined);
    fonts?.addEventListener?.("loadingdone", refit);

    return () => {
      active = false;
      observer.disconnect();
      fonts?.removeEventListener?.("loadingdone", refit);
      measurer.remove();
    };
  }, [text]);

  return (
    <h1 ref={ref} className={className}>
      {/* #597: `dir` on the run, not on the heading - the heading keeps the paragraph's direction, so
          the name still sits at the block's start rather than being pushed to the other edge. */}
      <bdi dir={dir}>{shown}</bdi>
    </h1>
  );
}
