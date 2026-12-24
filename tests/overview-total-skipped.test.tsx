// @vitest-environment jsdom
// #112 review: the group total leaves out an expense it cannot read exactly. The overview showed the
// resulting figure with nothing said, so a group whose rows are unreadable read as a group with no
// expenses at all, and a net balance that is not an amount of the currency read as 0 on the card a
// user is most likely to trust. These tests hold the notice and the dash.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
import { formatMoney } from "@/lib/money";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

type Props = {
  totalGroupExpensesMinor?: number;
  totalGroupExpensesSkipped?: number;
  myNetBalance?: number;
  currency?: string;
  byCurrency?: { currency: string; minor: number }[];
};

function renderTab(locale: "en" | "ar", props: Props = {}) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <OverviewTab
        totalGroupExpensesMinor={props.totalGroupExpensesMinor ?? 0}
        totalGroupExpensesSkipped={props.totalGroupExpensesSkipped ?? 0}
        totalGroupExpensesByCurrency={props.byCurrency ?? []}
        myNetBalance={props.myNetBalance ?? 0}
        balances={null}
        currency={props.currency ?? "USD"}
        currentUserId="u1"
      />
    </NextIntlClientProvider>
  );
}

/** The card whose heading is the given catalog string, so an assertion reads one card, not the page. */
function cardFor(container: HTMLElement, heading: string): HTMLElement {
  const title = [...container.querySelectorAll("h2")].find((h) => h.textContent === heading);
  if (!title) throw new Error(`no card headed ${heading}`);
  const card = title.closest("div.rounded-3xl");
  if (!(card instanceof HTMLElement)) throw new Error(`card headed ${heading} has no card element`);
  return card;
}

afterEach(cleanup);

describe("#112 the overview says when the total is not the whole group", () => {
  it("says how many expenses the total left out, in English", () => {
    const { container } = renderTab("en", { totalGroupExpensesSkipped: 2 });
    expect(container.textContent).toContain(
      "2 expenses could not be read exactly and are not included in this total"
    );
  });

  it("says it in Arabic too, with Arabic's own plural form for two", () => {
    const { container } = renderTab("ar", { totalGroupExpensesSkipped: 2 });
    const ar = messages("ar");
    // The two-form of the plural, not the generic `other`: 2 in Arabic is a distinct shape.
    expect(container.textContent).toContain("تعذّر قراءة مصروفين بدقة ولم يُحتسبا في هذا الإجمالي");
    expect(ar.overviewTab.skippedNotice).toContain("two {");
  });

  it("says nothing when every expense could be read", () => {
    const { container } = renderTab("en", { totalGroupExpensesSkipped: 0 });
    expect(container.textContent).not.toContain("could not be read exactly");
  });

  it("shows a dash, not zero, for a net balance that is not an amount of the currency", () => {
    const { container } = renderTab("en", { myNetBalance: 1.2345, currency: "USD" });
    const en = messages("en");
    const myCard = cardFor(container, en.overviewTab.myBalance);
    const totalCard = cardFor(container, en.overviewTab.totalExpenses);

    expect(myCard.textContent).toContain("—");
    expect(totalCard.textContent).not.toContain("—");
  });

  it("still shows a readable net balance as an amount", () => {
    const { container } = renderTab("en", { myNetBalance: 12.5, currency: "USD" });
    const myCard = cardFor(container, messages("en").overviewTab.myBalance);
    expect(myCard.textContent).not.toContain("—");
  });
});

// #615: a group can hold rows in more than one currency, and the total used to read every one of them
// in the group's currency. The figure is now the group's own bucket, and a second currency is listed
// beside it rather than added to it - there is no rate in this app to add them with.
describe("#615 a second currency is listed beside the total, not added to it", () => {
  it("lists the other bucket with its own amount, isolated, in English", () => {
    const { container } = renderTab("en", {
      totalGroupExpensesMinor: 1000,
      byCurrency: [{ currency: "JPY", minor: 100 }],
    });

    const sentence = messages("en").overviewTab.alsoRecorded.replace(
      "{amounts}",
      `\u2068${formatMoney(100, "JPY", "en")}\u2069`
    );
    expect(container.textContent).toContain(sentence);
    // The card's own figure is asserted where it is computed, in tests/group-total-expenses.test.tsx:
    // the card counts up from zero, so what jsdom sees first is not the value under test here.
  });

  it("says it in Arabic, from the Arabic catalogue rather than the English fallback", () => {
    const { container } = renderTab("ar", {
      totalGroupExpensesMinor: 1000,
      byCurrency: [{ currency: "EUR", minor: 2000 }],
    });

    const arabic = messages("ar").overviewTab.alsoRecorded as string;
    expect(arabic).not.toBe(messages("en").overviewTab.alsoRecorded);
    const sentence = arabic.replace("{amounts}", `\u2068${formatMoney(2000, "EUR", "ar")}\u2069`);
    expect(container.textContent).toContain(sentence);
    expect(/[\u0600-\u06FF]/.test(sentence)).toBe(true);
  });

  it("says nothing when every row is in the group's currency", () => {
    const { container } = renderTab("en", { totalGroupExpensesMinor: 1000 });
    expect(container.textContent).not.toContain(
      messages("en").overviewTab.alsoRecorded.split("{amounts}")[0].trim()
    );
  });
});
