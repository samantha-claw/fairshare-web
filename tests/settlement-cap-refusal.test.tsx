// @vitest-environment jsdom
// #92 - the settlement cap's refusal as the app reads it.
//
// The database half (`create_settlement`) refuses a request that would put the caller's pending
// instalments over what they owe, with SQLSTATE `P0092` and `pending=<n> room=<n> currency=<code>`
// in DETAIL. Before this, that refusal fell through the app's `23514` branch and told the user
// "Your balance in this group changed. Refresh and try again." - a sentence that cannot be acted on,
// because nothing changed and refreshing re-sends the same refused request.
//
// These tests are about the two halves of that: the detail is read without rounding it, and the
// sentence built from it is the one the user sees instead of the balance-changed one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, act, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSettlementCapDetail } from "@/lib/settlement-cap";

const h = vi.hoisted(() => ({
  rpcError: null as { code?: string; details?: string | null; message?: string } | null,
}));

const toastActions = { error: vi.fn(), success: vi.fn(), info: vi.fn(), confirm: vi.fn(async () => true) };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/" }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", Link: "a" }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => toastActions }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async () => ({ data: null, error: h.rpcError }),
  }),
}));

import { useGroupSettlements } from "@/hooks/group/use-group-settlements";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function wrapper(locale: "en" | "ar") {
  return ({ children }: { children: React.ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      {children}
    </NextIntlClientProvider>
  );
}

async function submitSettlement(locale: "en" | "ar" = "en") {
  const { result } = renderHook(() => useGroupSettlements("g1", "u1", vi.fn(), "EGP"), {
    wrapper: wrapper(locale),
  });

  act(() => {
    result.current.setSettleReceiver("22222222-2222-4222-8222-222222222222");
    result.current.setSettleAmount("30");
  });

  await act(async () => {
    await result.current.handleInitiateSettlement({
      preventDefault: () => {},
    } as unknown as React.FormEvent);
  });
}

afterEach(() => {
  cleanup();
  h.rpcError = null;
  toastActions.error.mockClear();
});

describe("#92 the settlement cap's sentence", () => {
  it("names what is pending and what is left, from DETAIL, instead of saying the balance changed", async () => {
    h.rpcError = { code: "P0092", details: "pending=30.00 room=20.00 currency=EGP" };

    await submitSettlement("en");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    const shown = toastActions.error.mock.calls[0][0] as string;
    expect(shown).toContain("30.00");
    expect(shown).toContain("20.00");
    expect(shown).not.toContain("balance in this group changed");
  });

  it("keeps a three-decimal currency's third digit rather than rounding it", async () => {
    // KWD is the currency in the data that carries three decimals; the point is that the amounts
    // travel from DETAIL to the formatter as strings, so nothing rounds them on the way.
    h.rpcError = { code: "P0092", details: "pending=1.234 room=0.500 currency=KWD" };

    await submitSettlement("en");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    const shown = toastActions.error.mock.calls[0][0] as string;
    expect(shown).toContain("1.234");
    expect(shown).toContain("0.500");
  });

  it("says the pending requests already cover it when there is no room left", async () => {
    h.rpcError = { code: "P0092", details: "pending=50.00 room=0.00 currency=EGP" };

    await submitSettlement("en");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    const shown = toastActions.error.mock.calls[0][0] as string;
    expect(shown).toContain("50.00");
    expect(shown).not.toContain("You can add");
  });

  it("does not put a number on screen when DETAIL cannot be read", async () => {
    h.rpcError = { code: "P0092", details: null };

    await submitSettlement("en");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    const shown = toastActions.error.mock.calls[0][0] as string;
    expect(shown).toContain("cannot be added");
    expect(shown).not.toMatch(/\d/);
  });

  it("leaves the other codes alone", async () => {
    h.rpcError = { code: "23514", details: null };

    await submitSettlement("en");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    expect(toastActions.error.mock.calls[0][0]).toContain("balance in this group changed");
  });

  it("shows the Arabic sentence in Arabic", async () => {
    h.rpcError = { code: "P0092", details: "pending=30.00 room=20.00 currency=EGP" };

    await submitSettlement("ar");

    await waitFor(() => expect(toastActions.error).toHaveBeenCalled());
    const shown = toastActions.error.mock.calls[0][0] as string;
    expect(shown).toContain(messages("ar").settleModal.pendingCap.split("{")[0].trim());
    expect(shown).toContain("30.00");
  });
});

describe("#92 reading the cap's DETAIL", () => {
  it("reads the three fields in any order, with extra spacing", () => {
    expect(parseSettlementCapDetail("currency=EGP   pending=30.00  room=20.00")).toEqual({
      pending: "30.00",
      room: "20.00",
      currency: "EGP",
    });
  });

  it("refuses a detail that is missing a field", () => {
    expect(parseSettlementCapDetail("pending=30.00 room=20.00")).toBeNull();
    expect(parseSettlementCapDetail("pending=30.00 currency=EGP")).toBeNull();
  });

  it("refuses a number it cannot read exactly", () => {
    expect(parseSettlementCapDetail("pending=1e3 room=20.00 currency=EGP")).toBeNull();
    expect(parseSettlementCapDetail("pending=thirty room=20.00 currency=EGP")).toBeNull();
    expect(parseSettlementCapDetail("pending=30,00 room=20.00 currency=EGP")).toBeNull();
  });

  it("refuses a currency that is not three letters", () => {
    expect(parseSettlementCapDetail("pending=30.00 room=20.00 currency=EG")).toBeNull();
    expect(parseSettlementCapDetail("pending=30.00 room=20.00 currency=EGPP")).toBeNull();
  });

  it("returns null for an absent detail rather than an empty object", () => {
    expect(parseSettlementCapDetail(null)).toBeNull();
    expect(parseSettlementCapDetail(undefined)).toBeNull();
    expect(parseSettlementCapDetail("")).toBeNull();
  });
});
