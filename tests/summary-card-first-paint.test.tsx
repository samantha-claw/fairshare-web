// @vitest-environment jsdom
// #616: the summary cards counted up from zero, and the spring behind them took about eight seconds
// to settle on the deployed build whatever the animation's declared duration said. For those seconds
// the DOM held numbers that were never a real total: a fast reader read one, a screen reader
// announcing the region read one, and every capture taken inside the window recorded one. The audit
// group's "moving total" was this (#614).
//
// What is asserted here is the behaviour the fix promises, and the first case is the one that would
// have caught the defect: the first paint carries the amount, with no timer advanced and no animation
// driven.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The reduced-motion path is driven from here rather than from `matchMedia`: framer-motion resolves
// that query once, in module state, so a stub installed mid-file does not reach the hook. This keeps
// the hook honest and lets one file cover all three paths.
const motion = vi.hoisted(() => ({ reduced: false, animateCalls: 0 }));
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  return {
    ...actual,
    useReducedMotion: () => motion.reduced,
    // Counted rather than replaced: the reduced-motion case has to prove the animation is never
    // driven, not merely that the value happens to be right.
    animate: (...args: Parameters<typeof actual.animate>) => {
      motion.animateCalls += 1;
      return actual.animate(...args);
    },
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard",
}));

import { OverviewTab } from "@/app/[locale]/dashboard/groups/[id]/_components/overview-tab";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const TOTAL = 1750;
const RAISED = 2000;

function tab(totalGroupExpensesMinor: number) {
  return (
    <NextIntlClientProvider locale="en" messages={messages("en")}>
      <OverviewTab
        totalGroupExpensesMinor={totalGroupExpensesMinor}
        totalGroupExpensesSkipped={0}
        totalGroupExpensesByCurrency={[]}
        myNetBalance={250}
        balances={null}
        currency="USD"
        currentUserId="u1"
      />
    </NextIntlClientProvider>
  );
}

/** The total card's amount element: the first of the two summary figures. */
const amountNode = (container: HTMLElement) => {
  const spans = Array.from(container.querySelectorAll("span.text-4xl"));
  return spans[0] as HTMLElement | undefined;
};

/** "$17.50" -> 17.5, so a rendered value can be compared as a number. */
const asNumber = (text: string | null | undefined): number | null => {
  const digits = (text ?? "").replace(/[^0-9.]/g, "");
  if (!digits) return null;
  const value = Number.parseFloat(digits);
  return Number.isFinite(value) ? value : null;
};

beforeEach(() => {
  motion.reduced = false;
  motion.animateCalls = 0;
});

afterEach(() => {
  cleanup();
});

describe("#616 the total card shows the amount, not a climb to it", () => {
  it("carries the amount in the markup of a real first render, where no effect runs at all", () => {
    // #616 review: `render()` in RTL flushes effects, so a component that starts at zero and sets the
    // amount in an effect passes a DOM first-paint assertion while still painting zero. This path runs
    // no effects, so a zero initial state cannot hide behind one.
    const markup = renderToStaticMarkup(tab(TOTAL));

    expect(markup).toContain("$17.50");
    expect(markup).not.toContain("$0.00");
  });

  it("shows the amount as soon as it is mounted, with no frame driven", () => {
    const { container } = render(tab(TOTAL));

    // After mount, effects included: the value is the amount and no animation was ever started. This
    // is the mounted state, not the first paint - the case above is the first paint.
    expect(amountNode(container)?.textContent).toBe("$17.50");
    expect(motion.animateCalls).toBe(0);
  });

  it("reaches the new value after a change, and passes only through values between the two", async () => {
    const { container, rerender } = render(tab(TOTAL));
    const node = amountNode(container) as HTMLElement;
    expect(node.textContent).toBe("$17.50");

    const seen: number[] = [];
    const observer = new MutationObserver(() => {
      const value = asNumber(node.textContent);
      if (value !== null) seen.push(value);
    });
    observer.observe(node, { characterData: true, childList: true, subtree: true });

    rerender(tab(RAISED));

    await waitFor(() => expect(asNumber(node.textContent)).toBe(20));
    observer.disconnect();

    // Every value the DOM held lies between the old amount and the new one: no frame shows a number
    // that is neither, and none overshoots.
    expect(seen.length).toBeGreaterThan(0);
    for (const value of seen) {
      expect(value).toBeGreaterThanOrEqual(17.5);
      expect(value).toBeLessThanOrEqual(20);
    }
  });

  it("keeps the range when the amount falls as well as when it rises", async () => {
    const { container, rerender } = render(tab(RAISED));
    const node = amountNode(container) as HTMLElement;
    expect(node.textContent).toBe("$20.00");

    const seen: number[] = [];
    const observer = new MutationObserver(() => {
      const value = asNumber(node.textContent);
      if (value !== null) seen.push(value);
    });
    observer.observe(node, { characterData: true, childList: true, subtree: true });

    rerender(tab(TOTAL));
    await waitFor(() => expect(asNumber(node.textContent)).toBe(17.5));
    observer.disconnect();

    // A tween from 20 down to 10 that passes through 25 is a different defect from one that overshoots
    // upward, and only one of them is caught by the rising case.
    expect(seen.length).toBeGreaterThan(0);
    for (const value of seen) {
      expect(value).toBeGreaterThanOrEqual(17.5);
      expect(value).toBeLessThanOrEqual(20);
    }
    // #617 review: the range alone is satisfied by a tween that never runs and jumps at the end - the
    // old value is inside the range too. A value strictly between the endpoints having been rendered
    // is what says the change was animated at all, the same shape the settle case uses.
    expect(seen.some((value) => value > 17.5 && value < 20)).toBe(true);
  });

  it("settles a change in about the tween's own duration - not instantly, not slowly", async () => {
    const { container, rerender } = render(tab(TOTAL));
    const node = amountNode(container) as HTMLElement;

    const seen: number[] = [];
    const observer = new MutationObserver(() => {
      const value = asNumber(node.textContent);
      if (value !== null) seen.push(value);
    });
    observer.observe(node, { characterData: true, childList: true, subtree: true });

    const started = Date.now();
    rerender(tab(RAISED));
    await waitFor(() => expect(asNumber(node.textContent)).toBe(20));
    const elapsed = Date.now() - started;
    observer.disconnect();

    // The tween is 300ms: an upper bound alone would pass a fix that removed the animation entirely,
    // so the lower side is a value strictly between the endpoints having been rendered - a jump from
    // one to the other writes only the final value, so it cannot produce one.
    expect(elapsed).toBeLessThanOrEqual(600);
    expect(seen.some((value) => value > 17.5 && value < 20)).toBe(true);
  });

  it("shows the amount immediately on mount and on change when reduced motion is requested", async () => {
    motion.reduced = true;

    const { container, rerender } = render(tab(TOTAL));
    const node = amountNode(container) as HTMLElement;

    // On mount: the amount, synchronously.
    expect(node.textContent).toBe("$17.50");

    // On change: the new amount, synchronously. No waitFor, no frame, no timer.
    rerender(tab(RAISED));
    expect(asNumber(node.textContent)).toBe(20);

    // And the animation was never driven on either path: a fix that only corrected the initial value
    // and left the tween in place would fail here.
    expect(motion.animateCalls).toBe(0);
  });
});
