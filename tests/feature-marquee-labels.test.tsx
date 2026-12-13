// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

// #20: the strip under the hero rendered two raw keys, "landing.features.items.transactionHistory"
// and the same for noAds, because those two entries only existed under landing.pricing.items. The
// marquee asks for eight labels; this pins all eight to real catalog strings in both locales.

vi.mock("@/components/ui/infinite-slider", () => ({
  InfiniteSlider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/ui/progressive-blur", () => ({
  ProgressiveBlur: () => null,
}));

import { FeatureMarquee } from "@/components/landing/feature-marquee";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#20 landing feature strip", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`renders eight real labels in ${locale}, none of them a key`, () => {
      const messages = messagesFor(locale);
      const items = messages.landing.features.items;

      const { container } = render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <FeatureMarquee />
        </NextIntlClientProvider>
      );

      const labels = Array.from(container.querySelectorAll("span")).map((el) => (el.textContent ?? "").trim());
      expect(labels).toHaveLength(8);

      for (const label of labels) {
        // A raw key renders as "landing.features.items.something" or as a bare key name.
        expect(label).not.toMatch(/^landing\./);
        expect(label).not.toMatch(/^(transactionHistory|noAds|groupSplitting|easyExpense|smartSettlements|qrInvites|notifications|balanceDashboard)$/);
        expect(label.length).toBeGreaterThan(2);
      }

      // The two that were missing are the point of the issue; check them by name.
      expect(labels).toContain(items.transactionHistory);
      expect(labels).toContain(items.noAds);
    });
  }

  it("has both keys in the catalog, and translated rather than copied", () => {
    const en = messagesFor("en").landing.features.items;
    const ar = messagesFor("ar").landing.features.items;
    for (const key of ["transactionHistory", "noAds"]) {
      expect(en[key]).toBeTruthy();
      expect(ar[key]).toBeTruthy();
      expect(ar[key]).not.toBe(en[key]);
    }
  });
});
