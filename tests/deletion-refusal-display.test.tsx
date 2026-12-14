// @vitest-environment jsdom
// #215 — the deletion refusal names the groups that block it in `error.details`, and the dialog used
// to ignore that and fall through to a generic failure. These render the dialog and assert what the
// user actually sees: the group names and their amounts, in both languages, and a sensible message
// when the payload is missing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const state = vi.hoisted(() => ({
  locale: "en",
  rpc: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("next-intl", async () => {
  const actual = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const load = (locale: string) =>
    JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));
  return {
    useLocale: () => state.locale,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: state.locale, messages: load(state.locale), namespace }),
  };
});

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/providers/toast-provider", () => ({
  useToast: () => ({
    error: state.toastError,
    success: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock("@/components/ui/modal", () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: state.rpc,
    auth: { signOut: async () => ({ error: null }) },
  }),
}));

import { DeleteAccountDialog } from "@/app/[locale]/dashboard/settings/_components/delete-account-dialog";
import en from "../messages/en.json";
import ar from "../messages/ar.json";
import { formatCurrency } from "@/lib/utils";

const CATALOGS = { en, ar } as const;
type Locale = keyof typeof CATALOGS;

const BLOCKERS = [
  { group_id: "g-1", group_name: "Al Noor", currency: "EUR", net_balance: 40 },
  { group_id: "g-1", group_name: "Al Noor", currency: "EGP", net_balance: 120 },
  { group_id: "g-2", group_name: "Beit Sitti", currency: "EUR", net_balance: -12.5 },
];

async function submitDeletion(locale: Locale) {
  state.locale = locale;
  render(<DeleteAccountDialog username="kli" />);

  fireEvent.click(screen.getByText(CATALOGS[locale].deleteAccount.button));
  fireEvent.change(screen.getByPlaceholderText("kli"), { target: { value: "kli" } });
  fireEvent.click(screen.getByText(CATALOGS[locale].deleteAccount.permanentlyDelete));

  await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("delete_my_account"));
}

afterEach(() => {
  cleanup();
  state.rpc.mockReset();
  state.toastError.mockReset();
});

describe("#215 the deletion refusal names the groups that block it", () => {
  it.each(["en", "ar"] as Locale[])(
    "shows each group once with its amounts, in %s",
    async (locale) => {
      state.rpc.mockResolvedValue({
        error: {
          code: "23514",
          message: "open balances",
          details: JSON.stringify(BLOCKERS),
        },
      });

      await submitDeletion(locale);
      await waitFor(() => expect(screen.getByText(CATALOGS[locale].deleteAccount.blockersTitle)).toBeTruthy());

      const text = document.body.textContent ?? "";
      expect(text).toContain("Al Noor");
      expect(text).toContain("Beit Sitti");
      // Each amount formatted with its own currency.
      expect(text).toContain(formatCurrency(40, "EUR", locale));
      expect(text).toContain(formatCurrency(120, "EGP", locale));
      expect(text).toContain(formatCurrency(-12.5, "EUR", locale));
      // Named once even though it carries two currency buckets.
      expect(text.split("Al Noor").length - 1).toBe(1);
    }
  );
});

// `23514` is not unique to open balances any more: the deleted-account guard raises it too. So the
// payload is what decides whether this is "settle these balances" or "something else refused you".
// Each of these is a 23514 that must fall through to the plain failure message with no group names.
describe("#215 a 23514 without a blockers payload is not shown as a balance refusal", () => {
  const unusable: [string, unknown][] = [
    ["no details at all", null],
    ["empty details", ""],
    ["the deleted-account refusal's own message", "CANNOT_ADD_DELETED_ACCOUNT"],
    ["JSON that parses to an object, not an array", JSON.stringify({ code: "CANNOT_ADD_DELETED_ACCOUNT" })],
    ["an empty blockers array", "[]"],
  ];

  const cases = unusable.flatMap(([label, details]) =>
    (["en", "ar"] as Locale[]).map((locale) => ({ label, details, locale }))
  );

  it.each(cases)(
    "shows the failure message and no group names for $label, in $locale",
    async ({ details, locale }) => {
      state.rpc.mockResolvedValue({
        error: { code: "23514", message: "CANNOT_ADD_DELETED_ACCOUNT", details },
      });

      await submitDeletion(locale);

      await waitFor(() =>
        expect(state.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.failed)
      );
      expect(screen.queryByText(CATALOGS[locale].deleteAccount.blockersTitle)).toBeNull();
      const text = document.body.textContent ?? "";
      expect(text).not.toContain("Al Noor");
      expect(text).not.toContain("Beit Sitti");
    }
  );
});
