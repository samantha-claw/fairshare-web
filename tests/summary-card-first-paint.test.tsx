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
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The reduced-motion path is driven from here rather than from `matchMedia`: framer-motion resolves
// that query once, in module state, so a stub installed mid-file does not reach the hook. This keeps
// the hook honest and lets one file cover all three paths.
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  return { ...actual, useReducedMotion: () => motion.reduced };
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
});

afterEach(() => {
  cleanup();
});

describe("#616 the total card shows the amount, not a climb to it", () => {
  it("renders the amount on the first paint, with no timer advanced and no animation driven", () => {
    const { container } = render(tab(TOTAL));

    // Read synchronously after render: nothing has been advanced, no frame has run, and the value is
    // already the final one. A card that starts at zero reads "$0.00" here.
    expect(amountNode(container)?.textContent).toBe("$17.50");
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

  it("settles a change well under a second", async () => {
    const { container, rerender } = render(tab(TOTAL));
    const node = amountNode(container) as HTMLElement;

    const started = Date.now();
    rerender(tab(RAISED));
    await waitFor(() => expect(asNumber(node.textContent)).toBe(20));

    expect(Date.now() - started).toBeLessThan(1000);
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
  });
});
