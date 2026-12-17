// @vitest-environment jsdom
// #112: the profile's activity log formatted every expense with no currency, which meant dollars:
// a 1234-yen expense in a yen group read as $1,234.00. The group's currency now travels with the row,
// so the figure is in the currency the expense was actually in. These tests read the row's own
// element, not the widget, so the assertion cannot be satisfied by some other number on the screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile",
}));

import { ActivityLog } from "@/app/[locale]/dashboard/profile/_components/activity-log";
import type { ProfileActivity } from "@/types/profile";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function activity(overrides: Partial<ProfileActivity> = {}): ProfileActivity {
  return {
    id: "a1",
    name: "Sushi",
    amount: 1234,
    created_at: new Date().toISOString(),
    group_name: "Tokyo",
    group_id: "g1",
    currency: "JPY",
    type: "expense",
    ...overrides,
  };
}

/** The money cell of the one activity row: the element that carries the formatted amount. */
function amountCell(container: HTMLElement): HTMLElement {
  const cell = container.querySelector("span.font-mono");
  if (!(cell instanceof HTMLElement)) throw new Error("no amount cell rendered");
  return cell;
}

function renderLog(rows: ProfileActivity[], locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <ActivityLog activities={rows} isOwnProfile />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#112 the profile activity log formats in the group's currency", () => {
  it("shows a yen expense in yen, with no decimals", () => {
    const { container } = renderLog([activity({ currency: "JPY", amount: 1234 })]);
    const text = amountCell(container).textContent ?? "";

    expect(text).toContain("¥");
    expect(text).not.toContain("$");
    expect(text).not.toContain(".00");
  });

  it("shows a dinar expense with its three decimals", () => {
    const { container } = renderLog([activity({ currency: "KWD", amount: 1.234 })]);
    const text = amountCell(container).textContent ?? "";

    expect(text).toContain("1.234");
  });

  it("still shows a dollar expense as dollars with two decimals", () => {
    const { container } = renderLog([activity({ currency: "USD", amount: 1234 })]);
    const text = amountCell(container).textContent ?? "";

    expect(text).toContain("$");
    expect(text).toContain("1,234.00");
  });

  it("shows a dash for a row that is not an amount of its currency", () => {
    const { container } = renderLog([activity({ currency: "JPY", amount: 12.5 })]);
    expect(amountCell(container).textContent).toContain("—");
  });
});
