// @vitest-environment jsdom
// #100 — the trigger can assign a different username than the one typed, and the profile edit path
// could surface the raw unique-violation text. These pin the three halves that can be checked
// without a server: the typed name is remembered exactly once, the notice speaks only when the two
// names differ, and a 23505 on save lands on the username field instead of the general error.
import { StrictMode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  updateError: null as null | { code?: string; message?: string },
  update: vi.fn(),
}));

vi.mock("next-intl", () => ({
  // #402: the profile hook reads the active locale to build the share link.
  useLocale: () => "en",
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

vi.mock("next/navigation", () => {
  // One stable router: a new object per render would rebuild the hook's callbacks every pass.
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile/edit" };
});

vi.mock("@/i18n/navigation", () => {
  const stableRouter = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
  return {
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
  // One stable router, like the real one: a fresh object per render rebuilds the hook's callbacks
  // and the effect refetches forever.
  useRouter: () => stableRouter,
  usePathname: () => "/dashboard/profile/edit",
  };
});

vi.mock("@/lib/supabase/client", () => {
  // The hook loads the profile first, then updates it. Each `from()` call gets its own chain so the
  // load can succeed while the update fails, which is the case these tests are about.
  const ROW = {
    display_name: "Kli",
    username: "kli",
    full_name: "Kli Mixico",
    avatar_url: "",
    bio: "",
    is_public: true,
  };
  const makeChain = () => {
    let updated = false;
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "maybeSingle", "single", "insert"]) {
      chain[method] = () => chain;
    }
    chain.update = (...args: unknown[]) => {
      updated = true;
      h.update(...args);
      return chain;
    };
    (chain as { then?: unknown }).then = (resolveFn: (value: unknown) => unknown) =>
      updated
        ? resolveFn({ data: h.updateError ? null : { id: "11111111-2222-3333-4444-555555555555" }, error: h.updateError })
        : resolveFn({ data: ROW, error: null });
    return chain;
  };
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "11111111-2222-3333-4444-555555555555" } },
        error: null,
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => makeChain(),
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
  };
  return { createClient: () => client };
});

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { AccountUsernameNotice, UsernameNotice } from "@/components/layout/username-notice";
import { rememberSignupUsername, takeSignupUsername } from "@/lib/signup-username";
import { useProfileEdit, USERNAME_TAKEN } from "@/hooks/use-profile-edit";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

beforeEach(() => {
  window.localStorage.clear();
  h.updateError = null;
  h.update.mockReset();
});
afterEach(cleanup);

describe("#196 remembering the requested username", () => {
  it("scopes each signup to its account and consumes each notice once", () => {
    rememberSignupUsername("alice-id", "  Ali_92  ");
    rememberSignupUsername("bob-id", "Bob");
    expect(takeSignupUsername("someone-else")).toBeNull();
    expect(takeSignupUsername("alice-id")).toBe("ali_92");
    expect(takeSignupUsername("alice-id")).toBeNull();
    expect(takeSignupUsername("bob-id")).toBe("bob");
  });

  it("ignores the legacy unscoped value rather than revealing it to another account", () => {
    window.localStorage.setItem("fairshare:signup-username", "somebody_else");
    expect(takeSignupUsername("new-user")).toBeNull();
    expect(window.localStorage.getItem("fairshare:signup-username")).toBeNull();
  });

  it("consumes the notice once and shows it after StrictMode replays the effect", () => {
    rememberSignupUsername("alice-id", "alice");
    rememberSignupUsername("bob-id", "bob");
    render(<StrictMode><AccountUsernameNotice userId="alice-id" assigned="alice_1" /></StrictMode>);
    expect(screen.getByRole("status").textContent).toContain('"typed":"alice"');
    expect(screen.getByRole("status").textContent).not.toContain("bob");
    expect(takeSignupUsername("alice-id")).toBeNull();
    expect(takeSignupUsername("bob-id")).toBe("bob");
  });

  it("writes under the Auth response ID after checking success, and reads on the matched shell", () => {
    const auth = read("hooks/use-auth.ts");
    const stash = auth.indexOf("rememberSignupUsername(authData.user.id, username)");
    expect(stash).toBeGreaterThan(auth.indexOf("if (!authData.user)"));
    expect(stash).toBeLessThan(auth.indexOf("if (authData.session)"));
    expect(read("components/layout/dashboard-shell.tsx")).toContain("key={profile.id} userId={profile.id}");
  });
});

describe("#100 the notice", () => {
  it("says nothing when the browser has no signup to compare, or the names match", () => {
    const { container, rerender } = render(<UsernameNotice assigned={null} typed={null} />);
    expect(container.textContent).toBe("");

    rerender(<UsernameNotice assigned="ali" typed={null} />);
    expect(container.textContent).toBe("");

    rerender(<UsernameNotice assigned="ali" typed="ali" />);
    expect(container.textContent).toBe("");

    rerender(<UsernameNotice assigned="ALI" typed="ali" />);
    expect(container.textContent).toBe("");
  });

  it("names both usernames when they differ, and offers the way to change it", () => {
    render(<UsernameNotice assigned="ali_a1b2c3" typed="ali" />);
    expect(screen.getByRole("status").textContent).toContain("ali_a1b2c3");
    expect(screen.getByRole("status").textContent).toContain("ali");
    expect(screen.getByText("change").closest("a")?.getAttribute("href")).toBe(
      "/dashboard/profile/edit"
    );
  });

  it("can be dismissed", () => {
    const { container } = render(<UsernameNotice assigned="ali_a1b2c3" typed="ali" />);
    fireEvent.click(screen.getByLabelText("dismiss"));
    expect(container.textContent).toBe("");
  });
});

describe("#100 renaming", () => {
  it("reports a taken username on the field, not the raw unique-violation text", async () => {
    h.updateError = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "profiles_username_key"',
    };

    const { result } = renderHook(() => useProfileEdit());
    await waitFor(() => expect(result.current.loading).toBe(false));

    result.current.updateField("username", "taken_name");
    await result.current.handleSave({ preventDefault: () => {} } as unknown as React.FormEvent);

    await waitFor(() => expect(result.current.errors.username).toBeTruthy());
    expect(result.current.errors.username).toBe(USERNAME_TAKEN);
    expect(result.current.errors.general).toBeUndefined();
  });

  it("keeps a real failure general, and does not swallow it", async () => {
    h.updateError = { code: "42501", message: "permission denied for table profiles" };

    const { result } = renderHook(() => useProfileEdit());
    await waitFor(() => expect(result.current.loading).toBe(false));

    result.current.updateField("display_name", "Kli");
    await result.current.handleSave({ preventDefault: () => {} } as unknown as React.FormEvent);

    await waitFor(() => expect(result.current.errors.general).toBeTruthy());
    expect(result.current.errors.username).toBeUndefined();
  });

  it("writes no English into the field error, and the page is what translates it", () => {
    const hook = read("hooks/use-profile-edit.ts");
    // Both sites — the pre-check that was already on main and the 23505 handler — set the code.
    expect(hook).not.toContain("This username is already taken.");
    expect(hook.match(/setErrors\(\{ username: USERNAME_TAKEN \}\)/g)?.length).toBe(2);

    const page = read("app/[locale]/dashboard/profile/edit/page.tsx");
    expect(page).toContain("USERNAME_TAKEN");
    expect(page).toContain('tAuth("usernameTaken")');
    expect(page).toContain('useTranslations("auth.register")');
  });

  it("reuses the catalog sentence the signup form already has, in both languages", () => {
    const en = JSON.parse(read("messages/en.json"));
    const ar = JSON.parse(read("messages/ar.json"));
    expect(en.auth.register.usernameTaken).toBeTruthy();
    expect(ar.auth.register.usernameTaken).toBeTruthy();
    expect(ar.auth.register.usernameTaken).not.toBe(en.auth.register.usernameTaken);
  });

  it("has both catalog strings, and the Arabic one is not the English one", () => {
    const en = JSON.parse(read("messages/en.json"));
    const ar = JSON.parse(read("messages/ar.json"));
    for (const catalog of [en, ar]) {
      expect(catalog.usernameNotice.title).toContain("{assigned}");
      expect(catalog.usernameNotice.body).toContain("{typed}");
      expect(catalog.usernameNotice.change).toBeTruthy();
      expect(catalog.usernameNotice.dismiss).toBeTruthy();
    }
    expect(ar.usernameNotice.title).not.toBe(en.usernameNotice.title);
  });
});
