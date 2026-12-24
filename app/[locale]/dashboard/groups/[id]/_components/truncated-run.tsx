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
import { useEffect, useRef, useState, type ReactNode } from "react";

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

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return;

    // #590: canvas `measureText` is not the layout's own arithmetic, so its answer can be a few pixels
    // wider than the box. That is not a rounding nuisance: the heading's own overflow would then clip
    // the run a second time, and the marker it draws sits at the block's inline end - the wrong end.
    // So the search is done with canvas for speed and the winner is then checked against the real
    // rendered width, shrinking a character at a time until it fits with a pixel to spare.
    const fit = () => {
      const style = getComputedStyle(element);
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      // #590 review: the search and the check below have to talk about the same box. Canvas measures
      // text, so its budget is the content box - clientWidth minus the padding, minus the pixel of
      // slack that keeps a rounding error from costing a character. The predicate below is an overflow
      // test against clientWidth, because `scrollWidth` includes the padding box and is never less
      // than clientWidth: comparing it to a content-box budget is false whenever there is any content,
      // which shrank every heading to a single ellipsis.
      const paddingLeft = parseFloat(style.paddingLeft || "0");
      const paddingRight = parseFloat(style.paddingRight || "0");
      const budget = element.clientWidth - paddingLeft - paddingRight - 1;
      let cut = truncateToWidth(text, budget, (candidate) => context.measureText(candidate).width);
      if (element.clientWidth === 0) {
        setShown(cut);
        return;
      }
      const bdi = element.querySelector("bdi");
      const fits = (candidate: string) => {
        // No layout engine (jsdom) reports a zero scrollWidth: there is nothing to verify against, so
        // the canvas answer stands rather than being shrunk to nothing.
        if (!bdi || element.scrollWidth === 0) return true;
        bdi.textContent = candidate;
        // Overflow test, not a budget test: `scrollWidth` is never less than `clientWidth`, so this
        // asks only "does the rendered content stick out of the box", which is the question with a
        // real-browser answer.
        return element.scrollWidth <= element.clientWidth;
      };
      let guard = cut.length + 1;
      while (cut.length > 1 && !fits(cut) && guard-- > 0) {
        cut = cut.length > 1 ? cut.slice(0, -2) + "…" : cut;
      }
      setShown(cut);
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
    };
  }, [text]);

  return (
    <h1 ref={ref} className={className}>
      <bdi>{shown}</bdi>
    </h1>
  );
}
