// @vitest-environment jsdom
// The You Owe card printed "−$0.00": the card passes sign="negative" to force the direction, and the
// prefix was rendered whatever the amount was. A zero has no sign to show.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile",
}));

import { CurrencyAmounts } from "@/app/[locale]/dashboard/profile/_components/stats-widgets";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));

function renderAmounts(minor: number, sign: "auto" | "positive" | "negative") {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CurrencyAmounts amounts={[{ currency: "USD", minor }]} baseClass="text-2xl" sign={sign} />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("a zero balance carries no sign", () => {
  it("does not print a minus on zero for a negative-direction card", () => {
    renderAmounts(0, "negative");

    const text = screen.getByText(/\$0\.00/).textContent ?? "";
    expect(text).not.toContain("−");
    expect(text).not.toContain("-");
  });

  it("still prints the sign the card asks for on a real amount", () => {
    renderAmounts(250, "negative");

    expect(screen.getByText(/250|\$2\.50/).textContent).toContain("−");
  });
});
