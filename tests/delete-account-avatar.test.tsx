// @vitest-environment jsdom
// #226 — deleting an account also has to remove the uploaded avatar object. The order matters (the
// storage call runs on the caller's own session, so it happens after the RPC commits and before signing
// out), the reference has to be read before the RPC clears it, and neither a failed cleanup nor an
// unconfirmed response may be reported as a clean deletion.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const OPEN_BALANCES = "CANNOT_DELETE_HAS_OPEN_BALANCES";
const BUCKET_URL = "https://mock.supabase.co/storage/v1/object/public/avatars";

const h = vi.hoisted(() => ({
  locale: "en",
  avatarUrl: null as string | null,
  calls: [] as string[],
  rpc: vi.fn(),
  remove: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next-intl", async () => {
  const actual = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const load = (locale: string) =>
    JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));
  return {
    useLocale: () => h.locale,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: h.locale, messages: load(h.locale), namespace }),
  };
});

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/providers/toast-provider", () => ({
  useToast: () => ({ error: h.toastError, success: h.toastSuccess, info: vi.fn() }),
}));

vi.mock("@/components/ui/modal", () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: h.rpc,
    auth: { getUser: h.getUser, signOut: h.signOut },
    storage: { from: () => ({ remove: h.remove }) },
    // The profile read that captures the avatar reference before the deletion clears it.
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { avatar_url: h.avatarUrl }, error: null }),
        }),
      }),
    }),
  }),
}));

import { DeleteAccountDialog } from "@/app/[locale]/dashboard/settings/_components/delete-account-dialog";
import en from "../messages/en.json";
import ar from "../messages/ar.json";

const CATALOGS = { en, ar } as const;
type Locale = keyof typeof CATALOGS;
const LOCALES = ["en", "ar"] as Locale[];

async function submitDeletion(locale: Locale) {
  h.locale = locale;
  render(<DeleteAccountDialog username="kli" />);

  fireEvent.click(screen.getByText(CATALOGS[locale].deleteAccount.button));
  fireEvent.change(screen.getByPlaceholderText("kli"), { target: { value: "kli" } });
  fireEvent.click(screen.getByText(CATALOGS[locale].deleteAccount.permanentlyDelete));

  await waitFor(() => expect(h.rpc).toHaveBeenCalled());
}

afterEach(() => {
  cleanup();
  h.avatarUrl = null;
  h.calls.length = 0;
  h.rpc.mockReset();
  h.remove.mockReset();
  h.getUser.mockReset();
  h.signOut.mockReset();
  h.toastError.mockReset();
  h.toastSuccess.mockReset();
});

function prime({ avatarUrl = null as string | null } = {}) {
  h.avatarUrl = avatarUrl;
  h.getUser.mockResolvedValue({ data: { user: { id: ME } }, error: null });
  h.signOut.mockImplementation(async () => {
    h.calls.push("signOut");
    return { error: null };
  });
  // PostgREST answers a successful void RPC with 204 and no body.
  h.rpc.mockImplementation(async () => {
    h.calls.push("rpc");
    return { data: null, error: null, status: 204 };
  });
  h.remove.mockImplementation(async () => {
    h.calls.push("remove");
    return { data: [{ name: "removed" }], error: null };
  });
}

describe("#226 deleting an account removes the current avatar object", () => {
  it("never touches storage when the deletion is refused", async () => {
    prime({ avatarUrl: `${BUCKET_URL}/${ME}/profile_image` });
    h.rpc.mockImplementation(async () => {
      h.calls.push("rpc");
      return {
        status: 400,
        error: {
          code: "23514",
          message: OPEN_BALANCES,
          details: JSON.stringify([
            { group_id: "g-1", group_name: "Al Noor", currency: "EUR", net_balance: 40 },
          ]),
        },
      };
    });

    await submitDeletion("en");
    await waitFor(() => expect(screen.getByText(en.deleteAccount.blockersTitle)).toBeTruthy());

    expect(h.remove).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
    expect(h.toastSuccess).not.toHaveBeenCalled();
  });

  it.each(LOCALES)("removes the object the profile points at, then signs out, in %s", async (locale) => {
    prime({ avatarUrl: `${BUCKET_URL}/${ME}/profile_image` });

    await submitDeletion(locale);
    await waitFor(() =>
      expect(h.toastSuccess).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.success)
    );

    expect(h.remove).toHaveBeenCalledWith([`${ME}/profile_image`]);
    // Order is the contract: the storage call needs the session that signing out ends.
    expect(h.calls).toEqual(["rpc", "remove", "signOut"]);
  });

  it("uses the reference, not a computed key, when the profile points at an older object name", async () => {
    prime({ avatarUrl: `${BUCKET_URL}/${ME}/avatar-2025.png?t=1700000000` });

    await submitDeletion("en");
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());

    expect(h.remove).toHaveBeenCalledWith([`${ME}/avatar-2025.png`]);
  });

  it("removes nothing when the reference is empty, and does not claim a cleanup", async () => {
    prime({ avatarUrl: null });

    await submitDeletion("en");
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());

    expect(h.remove).not.toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
    expect(h.calls).toEqual(["rpc", "signOut"]);
  });

  it("will not remove a path outside the caller's own folder", async () => {
    prime({ avatarUrl: `${BUCKET_URL}/${OTHER}/profile_image` });

    await submitDeletion("en");
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());

    expect(h.remove).not.toHaveBeenCalled();
  });

  it("treats NoSuchKey on the referenced object as already gone", async () => {
    prime({ avatarUrl: `${BUCKET_URL}/${ME}/profile_image` });
    h.remove.mockImplementation(async () => {
      h.calls.push("remove");
      return { data: null, error: { message: "NoSuchKey", statusCode: "404" } };
    });

    await submitDeletion("en");
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());

    expect(h.toastError).not.toHaveBeenCalled();
    expect(h.calls).toEqual(["rpc", "remove", "signOut"]);
  });

  it.each(LOCALES)(
    "reports a committed deletion whose cleanup failed, in %s",
    async (locale) => {
      prime({ avatarUrl: `${BUCKET_URL}/${ME}/profile_image` });
      h.remove.mockImplementation(async () => {
        h.calls.push("remove");
        return { data: null, error: { message: "new row violates row-level security policy" } };
      });

      await submitDeletion(locale);
      await waitFor(() =>
        expect(h.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.avatarNotRemoved)
      );

      expect(h.toastSuccess).not.toHaveBeenCalled();
      expect(h.calls).toEqual(["rpc", "remove"]);
    }
  );
});

describe("#226 a response that proves nothing is not reported as either outcome", () => {
  const ambiguous: { label: string; shape: () => Promise<unknown> }[] = [
    {
      label: "a network failure with no SQLSTATE",
      shape: async () => {
        h.calls.push("rpc");
        return { status: 0, error: { message: "TypeError: Failed to fetch", code: "" } };
      },
    },
    {
      label: "a throw",
      shape: async () => {
        h.calls.push("rpc");
        throw new Error("socket hang up");
      },
    },
    {
      label: "a 200 that is not the void answer",
      shape: async () => {
        h.calls.push("rpc");
        return { data: null, error: null, status: 200 };
      },
    },
  ];

  const cases = ambiguous.flatMap((entry) => LOCALES.map((locale) => ({ ...entry, locale })));

  it.each(cases)("says it could not confirm, for $label, in $locale", async ({ shape, locale }) => {
    prime({ avatarUrl: `${BUCKET_URL}/${ME}/profile_image` });
    h.rpc.mockImplementation(shape);

    await submitDeletion(locale);
    await waitFor(() =>
      expect(h.toastError).toHaveBeenCalledWith(CATALOGS[locale].deleteAccount.errors.unconfirmed)
    );

    // Neither "your account is intact" nor "it was deleted": storage and the session are untouched.
    expect(h.toastSuccess).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
  });
});
