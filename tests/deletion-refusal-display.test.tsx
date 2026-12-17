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
    auth: {
      getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }),
      signOut: async () => ({ error: null }),
    },
    // #226 added a profile read and a storage client to the same handler; these refusals never reach
    // either of them past the read.
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { avatar_url: null }, error: null }) }),
      }),
    }),
    storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) },
  }),
}));

import { DeleteAccountDialog } from "@/app/[locale]/dashboard/settings/_components/delete-account-dialog";
import en from "../messages/en.json";
import ar from "../messages/ar.json";
import { formatStoredAmount } from "@/lib/money";

const CATALOGS = { en, ar } as const;
type Locale = keyof typeof CATALOGS;

const BLOCKERS = [
  { group_id: "g-1", group_name: "Al Noor", currency: "EUR", net_balance: 40 },
  { group_id: "g-1", group_name: "Al Noor", currency: "EGP", net_balance: 120 },
  { group_id: "g-2", group_name: "Beit Sitti", currency: "EUR", net_balance: -12.5 },
];

// The identifiers from the refusal contract on #215 (comment 7685421518, measured at `386ad84`).
const OPEN_BALANCES = "CANNOT_DELETE_HAS_OPEN_BALANCES";
const ADD_DELETED_ACCOUNT = "CANNOT_ADD_DELETED_ACCOUNT";
const HAS_DEBT = "CANNOT_DELETE_HAS_DEBT";
const OWNS_GROUPS = "CANNOT_DELETE_OWNS_GROUPS";
const CHECK_VIOLATION =
  'new row for relation "expenses" violates check constraint "positive_amount"';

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

const LOCALES = ["en", "ar"] as Locale[];

describe("#215 the deletion refusal names the groups that block it", () => {
  it.each(LOCALES)("shows each group once with its amounts, in %s", async (locale) => {
    state.rpc.mockResolvedValue({
      error: { code: "23514", message: OPEN_BALANCES, details: JSON.stringify(BLOCKERS) },
    });

    await submitDeletion(locale);
    await waitFor(() => expect(screen.getByText(CATALOGS[locale].deleteAccount.blockersTitle)).toBeTruthy());

    const text = document.body.textContent ?? "";
    expect(text).toContain("Al Noor");
    expect(text).toContain("Beit Sitti");
    // Each amount formatted with its own currency.
    expect(text).toContain(formatStoredAmount(40, "EUR", locale));
    expect(text).toContain(formatStoredAmount(120, "EGP", locale));
    expect(text).toContain(formatStoredAmount(-12.5, "EUR", locale));
    // Named once even though it carries two currency buckets.
    expect(text.split("Al Noor").length - 1).toBe(1);
    // The machine identifier is never shown to a person.
    expect(text).not.toContain(OPEN_BALANCES);
  });
});

// `23514` is a class, not a refusal: the deleted-account guard and ordinary CHECK violations share it.
// Only the balances identifier with a parsable, non-empty array may name groups. Everything else,
// including another identifier carrying a group-shaped payload, says the generic thing.
describe("#215 only the balances identifier with a usable payload names groups", () => {
  const unusable: { label: string; code: string; message: string; details: unknown }[] = [
    {
      label: "the deleted-account guard with its own object payload",
      code: "23514",
      message: ADD_DELETED_ACCOUNT,
      details: JSON.stringify({ user_id: "u-1", path: "group_members" }),
    },
    {
      label: "the deleted-account guard refusing an expense payer",
      code: "23514",
      message: ADD_DELETED_ACCOUNT,
      details: JSON.stringify({ user_id: "u-1", path: "expenses.paid_by" }),
    },
    {
      label: "a different identifier carrying a valid group array",
      code: "23514",
      message: ADD_DELETED_ACCOUNT,
      details: JSON.stringify(BLOCKERS),
    },
    {
      label: "an empty message carrying a valid group array",
      code: "23514",
      message: "",
      details: JSON.stringify(BLOCKERS),
    },
    {
      label: "an ordinary check-constraint failure",
      code: "23514",
      message: CHECK_VIOLATION,
      details: null,
    },
    { label: "open balances with no details", code: "23514", message: OPEN_BALANCES, details: null },
    { label: "open balances with an empty string", code: "23514", message: OPEN_BALANCES, details: "" },
    {
      label: "open balances with an object instead of an array",
      code: "23514",
      message: OPEN_BALANCES,
      details: JSON.stringify({ user_id: "u-1", path: "group_members" }),
    },
    { label: "open balances with an empty array", code: "23514", message: OPEN_BALANCES, details: "[]" },
  ];

  const cases = unusable.flatMap((entry) => LOCALES.map((locale) => ({ ...entry, locale })));

  it.each(cases)("shows the failure message and no group names for $label, in $locale", async ({
    code,
    message,
    details,
    locale,
  }) => {
    state.rpc.mockResolvedValue({ error: { code, message, details } });

    await submitDeletion(locale);

    await waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.failed)
    );
    expect(screen.queryByText(CATALOGS[locale].deleteAccount.blockersTitle)).toBeNull();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Al Noor");
    expect(text).not.toContain("Beit Sitti");
  });
});

describe("#215 the two P0001 raises are told apart by their identifier", () => {
  it.each(LOCALES)("shows the debt message for %s", async (locale) => {
    state.rpc.mockResolvedValue({ error: { code: "P0001", message: HAS_DEBT, details: null } });

    await submitDeletion(locale);

    await waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.hasDebt)
    );
    expect(state.toastError).not.toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.failed);
  });

  it.each(LOCALES)("does not call owning a group a debt, in %s", async (locale) => {
    state.rpc.mockResolvedValue({ error: { code: "P0001", message: OWNS_GROUPS, details: null } });

    await submitDeletion(locale);

    await waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.failed)
    );
    expect(state.toastError).not.toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.hasDebt);
  });
});
