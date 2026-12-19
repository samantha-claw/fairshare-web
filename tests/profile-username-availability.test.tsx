// @vitest-environment jsdom
// #366 — the profile-edit username field had no typing-time check, so a taken name was refused only
// after pressing save. These render the form and type into the field, then read what a person sees.
//
// The hard case is the user's own username: `username_available` answers false for it, because the
// row it finds is theirs, so a naive reuse of the signup check would tell someone their own name is
// taken. One case per language, and one for the own name, because a message that only reads
// correctly in English is a message that only works for half the users.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const OWN_USERNAME = "khalid";

const h = vi.hoisted(() => ({
  /** Names the fake server says are taken. */
  taken: new Set(["khalid", "sara", "omar"]),
  locale: "en" as "en" | "ar",
  availabilityCalls: [] as string[],
  /** When set, the availability RPC fails with this instead of answering. */
  rpcError: null as null | { message: string },
}));

const catalogs = vi.hoisted(() => ({
  en: require("../messages/en.json") as Record<string, unknown>,
  ar: require("../messages/ar.json") as Record<string, unknown>,
}));

function lookup(catalog: Record<string, unknown>, path: string): string {
  return path.split(".").reduce<unknown>((node, key) => {
    if (node && typeof node === "object") return (node as Record<string, unknown>)[key];
    return undefined;
  }, catalog) as string;
}

vi.mock("next-intl", () => ({
  useTranslations: (namespace?: string) => (key: string) => {
    const catalog = catalogs[h.locale] as Record<string, unknown>;
    const path = namespace ? `${namespace}.${key}` : key;
    const value = lookup(catalog, path);
    return typeof value === "string" ? value : path;
  },
  useLocale: () => h.locale,
}));

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useRouter: () => router,
  usePathname: () => "/dashboard/profile/edit",
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

vi.mock("@/lib/supabase/client", () => {
  const profile = {
    display_name: "Khalid",
    username: "khalid",
    full_name: "Khalid",
    avatar_url: "",
    bio: "",
  };

  const chain = (rows: unknown) => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: () => Promise.resolve({ data: profile, error: null }),
      single: () => Promise.resolve({ data: profile, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    return builder;
  };

  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => chain(profile),
    rpc: async (fn: string, args: { _username?: string }) => {
      if (fn !== "username_available") return { data: null, error: null };
      const name = (args._username ?? "").toLowerCase();
      h.availabilityCalls.push(name);
      if (h.rpcError) return { data: null, error: h.rpcError };
      return { data: !h.taken.has(name), error: null };
    },
    storage: { from: () => ({ upload: vi.fn(), remove: vi.fn(), getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
    channel: () => {
      const ch = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => {},
  };
  return { createClient: () => client };
});

import EditProfilePage from "@/app/[locale]/dashboard/profile/edit/page";

afterEach(() => {
  cleanup();
  h.locale = "en";
  h.availabilityCalls = [];
});

const typeUsername = (value: string) => {
  const input = document.getElementById("username") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  return input;
};

describe("#366 the profile form says what a username is while it is being typed", () => {
  it("tells an English reader that a taken name is taken, and offers alternatives", async () => {
    h.locale = "en";
    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    typeUsername("sara");

    await waitFor(() => expect(screen.getByText("Username is taken.")).toBeTruthy(), { timeout: 4000 });
    await waitFor(() => expect(screen.getByText("Available alternatives")).toBeTruthy(), { timeout: 4000 });
  });

  it("says the same thing to an Arabic reader, in Arabic", async () => {
    h.locale = "ar";
    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    typeUsername("sara");

    const arabicTaken = lookup(catalogs.ar as Record<string, unknown>, "auth.register.usernameTaken");
    await waitFor(() => expect(screen.getByText(arabicTaken)).toBeTruthy(), { timeout: 4000 });
    // And not the English sentence sitting in the Arabic UI.
    expect(screen.queryByText("Username is taken.")).toBeNull();
  });

  it("does not call the user's own username taken", async () => {
    h.locale = "en";
    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    // The field already holds the own name, so type towards it: React only fires a change when the
    // value actually differs, and a same-value change would leave this case testing nothing.
    typeUsername("khal");
    typeUsername(OWN_USERNAME);

    // Wait past the debounce before asserting absence: a check that simply had not fired yet would
    // also show no call and no message, which is how an assertion like this passes while proving
    // nothing. 700ms is the debounce plus room for the call this must not make.
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(h.availabilityCalls).toEqual([]);
    expect(screen.queryByText("Username is taken.")).toBeNull();
    expect(screen.queryByText("Username is available!")).toBeNull();
  });

  it("says an available name is available", async () => {
    h.locale = "en";
    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    typeUsername("brand_new_name");

    await waitFor(() => expect(screen.getByText("Username is available!")).toBeTruthy(), { timeout: 4000 });
  });

  it("puts a chosen suggestion in the field and stops calling it taken", async () => {
    // The chips are the point of the message: a person reading "taken" needs somewhere to go, and
    // clicking one has to leave the field in a state the form will accept.
    h.locale = "en";
    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    typeUsername("sara");

    await waitFor(() => expect(screen.getByText("Username is taken.")).toBeTruthy(), { timeout: 4000 });
    const chips = await screen.findAllByRole("button", { name: /^@/ });
    expect(chips.length).toBeGreaterThan(0);

    const chosen = chips[0].textContent!.replace("@", "");
    fireEvent.click(chips[0]);

    const input = document.getElementById("username") as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe(chosen));
    expect(screen.queryByText("Username is taken.")).toBeNull();
    expect(screen.getByText("Username is available!")).toBeTruthy();
  });

  it("says the lookup failed when the RPC errors, rather than calling the name free", async () => {
    // #62's defect one layer down: an answer the client cannot read must never render as a green
    // tick. The code already does this; this is the witness that would notice if it stopped.
    h.locale = "en";
    h.rpcError = { message: "permission denied for function username_available" };

    render(<EditProfilePage />);
    await screen.findByDisplayValue(OWN_USERNAME);

    typeUsername("brand_new_name");

    const errorSentence = lookup(catalogs.en as Record<string, unknown>, "auth.register.usernameError");
    await waitFor(() => expect(screen.getByText(errorSentence)).toBeTruthy(), { timeout: 4000 });
    expect(screen.queryByText("Username is available!")).toBeNull();
    expect(screen.queryByText("Username is taken.")).toBeNull();
  });
});
