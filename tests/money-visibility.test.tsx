// @vitest-environment jsdom
// #282 finding 2: five show/hide controls, each with its own `useState(true)`, so two cards could
// hide their amounts while the list beside them still showed them. These cases pin the two properties
// that make the replacement one control rather than five: every surface reads the same value, and the
// value survives a navigation - which none of the five did.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resetMoneyVisibility, useMoneyVisibility } from "@/hooks/use-money-visibility";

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

function Surface({ name }: { name: string }) {
  const [visible, setVisible] = useMoneyVisibility();
  return (
    <div>
      <span data-testid={`${name}-state`}>{visible ? "shown" : "hidden"}</span>
      <button type="button" onClick={() => setVisible(!visible)}>
        {name} toggle
      </button>
    </div>
  );
}

beforeEach(() => resetMoneyVisibility());
afterEach(() => {
  cleanup();
  resetMoneyVisibility();
});

describe("#282 finding 2 one visibility control", () => {
  it("hides on every surface at once", () => {
    render(
      <>
        <Surface name="overview" />
        <Surface name="widget" />
      </>
    );

    expect(screen.getByTestId("overview-state").textContent).toBe("shown");
    expect(screen.getByTestId("widget-state").textContent).toBe("shown");

    fireEvent.click(screen.getByText("overview toggle"));

    // The defect was two cards shown beside a masked list; here the second surface follows the first.
    expect(screen.getByTestId("overview-state").textContent).toBe("hidden");
    expect(screen.getByTestId("widget-state").textContent).toBe("hidden");
  });

  it("keeps the choice across a remount, which none of the five did", () => {
    const first = render(<Surface name="overview" />);
    fireEvent.click(screen.getByText("overview toggle"));
    expect(screen.getByTestId("overview-state").textContent).toBe("hidden");
    first.unmount();

    // A navigation mounts the other surface fresh; the stored value is what it reads.
    render(<Surface name="widget" />);
    expect(screen.getByTestId("widget-state").textContent).toBe("hidden");
  });

  it("shows the amounts to a first-time reader", () => {
    render(<Surface name="overview" />);
    // Hiding is the deliberate act: a reader who has never touched the control sees their money.
    expect(screen.getByTestId("overview-state").textContent).toBe("shown");
    expect(window.localStorage.getItem("fairshare.moneyVisible")).toBeNull();
  });
});

describe("#282 finding 2 the group Overview has one control", () => {
  function renderTab(locale: "en" | "ar" = "en") {
    return render(
      <NextIntlClientProvider locale={locale} messages={messages(locale)}>
        <OverviewTab
          totalGroupExpensesMinor={250000}
          totalGroupExpensesSkipped={0}
          totalGroupExpensesByCurrency={[]}
          myNetBalance={50000}
          balances={null}
          currency="EGP"
          currentUserId="u1"
        />
      </NextIntlClientProvider>
    );
  }

  for (const locale of ["en", "ar"] as const) {
    it(`offers exactly one visibility control and masks every card with it (${locale})`, () => {
      const { container } = renderTab(locale);

      // Three cards used to carry three buttons. The control is the only one left, and it is the only
      // writer, so there is no way to end up with two cards shown beside a masked list.
      // The label is the button's text now and was its `aria-label` before, so both shapes are read:
      // the old cards were icon-only, and a selector that missed them would "pass" against the defect.
      const controls = [...container.querySelectorAll("button[aria-pressed]")].filter((button) =>
        /hide|show|إخفاء|إظهار/i.test(`${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""}`)
      );
      expect(controls, `expected one visibility control, found ${controls.length}`).toHaveLength(1);

      fireEvent.click(controls[0]);

      // Both money cards mask together; before, each one decided for itself.
      expect(container.querySelectorAll("span").length).toBeGreaterThan(0);
      expect((container.textContent ?? "").split("••••••").length - 1).toBeGreaterThanOrEqual(2);
    });
  }
});
