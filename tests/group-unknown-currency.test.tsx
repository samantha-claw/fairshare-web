// @vitest-environment jsdom
// PR A: a group stored with a currency this runtime does not know took the whole route down, because
// `formatMoney` threw while rendering it. Presentation must not do that: the amount renders with the
// code beside it instead, and the arithmetic helpers keep throwing so no exponent is ever guessed.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { SummaryCards } from "@/app/[locale]/dashboard/groups/[id]/_components/summary-cards";
import { currencyExponent, formatMoney } from "@/lib/money";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));

function renderCards(currency: string) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SummaryCards totalGroupExpensesMinor={250} myNetBalance={0} pendingCount={0} currency={currency} />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("a group whose currency this runtime does not know", () => {
  it("renders the amount and the code instead of throwing", () => {
    renderCards("ZZZ");

    expect(screen.getByText("2.50 ZZZ")).toBeTruthy();
  });

  it("still formats a known currency normally", () => {
    renderCards("USD");

    expect(screen.getByText("$2.50")).toBeTruthy();
    expect(screen.queryByText(/ZZZ/)).toBeNull();
  });

  it("keeps the arithmetic helpers strict, so no exponent is guessed", () => {
    expect(() => currencyExponent("ZZZ")).toThrowError(/Unsupported currency/);
    expect(formatMoney(250, "ZZZ", "en-US")).toBe("2.50 ZZZ");
  });
});
