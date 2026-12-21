// @vitest-environment jsdom
// #391: the picker offered twenty hardcoded codes while the create schema validated against the
// runtime's own currency table, so the two could disagree and nothing compared them. A group written
// with a code its reader could not format was unopenable.
//
// The check that was missing is the round trip, so that is what this file does: for every code the
// picker offers, run the value through the path a real group takes - the create schema, the stored
// upper-case code, the money module's read side - and then render a group component with it. A code
// that passes the schema but cannot render fails here rather than in someone's browser.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { CURRENCIES, CURRENCY_CODES, isPinnedCurrency } from "@/lib/currencies";
import { createGroupSchema, groupSettingsSchema } from "@/lib/validations";
import { currencyExponent, formatMoney, toMinorUnits } from "@/lib/money";
import { SummaryCards } from "@/app/[locale]/dashboard/groups/[id]/_components/summary-cards";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));

afterEach(cleanup);

describe("#391 the currency list the app offers is the list it accepts and can render", () => {
  it("offers twenty distinct codes, all upper case", () => {
    expect(CURRENCIES).toHaveLength(20);
    expect(new Set(CURRENCY_CODES).size).toBe(20);
    for (const code of CURRENCY_CODES) expect(code).toBe(code.toUpperCase());
  });

  it("accepts every offered code at the create schema and the settings schema", () => {
    for (const code of CURRENCY_CODES) {
      expect(createGroupSchema.safeParse({ name: "Trip", currency: code }).success, code).toBe(true);
      expect(groupSettingsSchema.safeParse({ name: "Trip", currency: code }).success, code).toBe(true);
      expect(isPinnedCurrency(code), code).toBe(true);
      expect(isPinnedCurrency(code.toLowerCase()), code).toBe(true);
    }
  });

  it("refuses a code it does not offer, even when the runtime knows it", () => {
    // SEK is a real ISO code that Intl formats, so the old schema let it through while the picker
    // never offered it. The write is refused now; the display still works for rows already stored.
    expect(isPinnedCurrency("SEK")).toBe(false);
    expect(createGroupSchema.safeParse({ name: "Trip", currency: "SEK" }).success).toBe(false);
    expect(() => formatMoney(100, "SEK", "en")).not.toThrow();
  });

  it("keeps the picker and the schema on the same list", () => {
    const offered = CURRENCY_CODES.join(",");
    const accepted = CURRENCY_CODES.filter(
      (code) => createGroupSchema.safeParse({ name: "Trip", currency: code }).success
    ).join(",");
    expect(accepted).toBe(offered);
  });
});

describe("#391 every offered code survives create, store, read and render", () => {
  for (const { code } of CURRENCIES) {
    it(`${code} round trips`, () => {
      // Create: the schema accepts it and hands back the code the database will store.
      const parsed = createGroupSchema.safeParse({ name: "Trip", currency: code });
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      const stored = parsed.data.currency;
      expect(stored).toBe(code);

      // Read: the amount goes out and comes back through the money module without throwing.
      expect(() => currencyExponent(stored)).not.toThrow();
      const minor = toMinorUnits("10", stored);
      expect(formatMoney(minor, stored, "en")).toContain("10");

      // Render: a group component draws the amount with this currency and does not throw.
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <SummaryCards
            totalGroupExpensesMinor={minor}
            myNetBalance={0}
            pendingCount={0}
            currency={stored}
          />
        </NextIntlClientProvider>
      );
      expect(screen.getAllByText(/10/).length).toBeGreaterThan(0);
      cleanup();
    });
  }
});
