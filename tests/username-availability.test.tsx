// @vitest-environment jsdom
// #62 — both availability checks queried `profiles` directly, from a page with no session. Every
// policy on that table is `TO authenticated`, RLS answers zero rows rather than an error, so every
// username read as available and the "taken" branch could never fire. The fix is one function that
// can answer before a session exists, called from both places.
//
// These assert what the person sees: the indicator's state, whether `auth.signUp` was reached, and
// the message they are left with. They also assert the thing that would quietly undo the fix - a
// `profiles` query coming back into this hook.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  signUp: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/register",
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/register",
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: h.rpc,
    auth: {
      signUp: h.signUp,
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
      getUser: async () => ({ data: { user: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  }),
}));

import { useAuth } from "@/hooks/use-auth";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  h.rpc.mockReset();
  h.signUp.mockReset();
});

afterEach(cleanup);

describe("#62 the live availability indicator", () => {
  it("says available only when the function says so", async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    const { result } = renderHook(() => useAuth());

    result.current.checkUsername("sara");
    await waitFor(() => expect(result.current.usernameStatus).toBe("available"), { timeout: 2000 });

    expect(h.rpc).toHaveBeenCalledWith("username_available", { _username: "sara" });
  });

  it("says taken for a name the function refuses, and offers names it has checked too", async () => {
    // The hook asks about the typed name, then about each candidate. Every candidate comes back
    // free except the second one, which must not be offered.
    let call = 0;
    h.rpc.mockImplementation(async (_fn: string, args: { _username: string }) => {
      call += 1;
      if (call === 1) return { data: false, error: null };
      return { data: args._username !== "sara24", error: null };
    });

    const { result } = renderHook(() => useAuth());
    result.current.checkUsername("sara");

    await waitFor(() => expect(result.current.usernameStatus).toBe("taken"), { timeout: 2000 });
    await waitFor(() => expect(result.current.usernameSuggestions.length).toBe(3), { timeout: 2000 });

    // A suggestion is a name the same function called free; nothing is offered on a guess.
    expect(result.current.usernameSuggestions).not.toContain("sara24");
    // And the suggestions came from the function, not from a bulk read of `profiles`.
    for (const call of h.rpc.mock.calls) {
      expect(call[0]).toBe("username_available");
    }
  });

  it("does not report available when the check itself failed", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "network" } });
    const { result } = renderHook(() => useAuth());

    result.current.checkUsername("sara");
    await waitFor(() => expect(result.current.usernameStatus).toBe("error"), { timeout: 2000 });
  });

  it("does not report available on a shape it does not understand", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    const { result } = renderHook(() => useAuth());

    result.current.checkUsername("sara");
    await waitFor(() => expect(result.current.usernameStatus).toBe("error"), { timeout: 2000 });
  });
});

describe("#62 the check at submission", () => {
  const payload = {
    email: "sara@example.com",
    password: "correct horse battery",
    confirmPassword: "correct horse battery",
    username: "sara",
    fullName: "Sara Ahmed",
  };

  it("stops before creating an auth user when the name is taken", async () => {
    h.rpc.mockResolvedValue({ data: false, error: null });
    const { result } = renderHook(() => useAuth());

    await result.current.signUp(payload);

    // This is the assertion the old code could never satisfy: it never reached "taken".
    expect(h.signUp).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.error?.field).toBe("username"));
    expect(result.current.usernameStatus).toBe("taken");
  });

  it("creates the auth user when the name is free", async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    h.signUp.mockResolvedValue({
      data: { user: { id: "u1", identities: [{ id: "i" }] }, session: null },
      error: null,
    });
    const { result } = renderHook(() => useAuth());

    await result.current.signUp(payload);

    expect(h.signUp).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith("username_available", { _username: "sara" });
  });

  it("turns a lost race into the username's message, not a database error", async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    h.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { code: "23505", message: 'duplicate key value violates unique constraint "profiles_username_key"' },
    });
    const { result } = renderHook(() => useAuth());

    await result.current.signUp(payload);

    await waitFor(() => expect(result.current.error?.field).toBe("username"));
    expect(result.current.error?.message).toMatch(/just taken/i);
    expect(result.current.error?.message).not.toMatch(/duplicate key/i);
  });

  it("leaves a unique violation that is not about the username alone", async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    h.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { code: "23505", message: 'duplicate key value violates unique constraint "users_email_key"' },
    });
    const { result } = renderHook(() => useAuth());

    await result.current.signUp(payload);

    await waitFor(() => expect(result.current.error?.field).toBe("general"));
    // Not rewritten into a username message it would be wrong about.
    expect(result.current.error?.message).not.toMatch(/just taken/i);
  });
});

describe("#62 one availability path", () => {
  it("queries no table for availability, only the function", () => {
    const source = readFileSync(join(process.cwd(), "hooks/use-auth.ts"), "utf8");
    // A `profiles` read from this page is the bug: it answers zero rows and reads as "free".
    expect(source).not.toMatch(/\.from\(\s*["']profiles["']\s*\)/);
    expect(source).toMatch(/rpc\(\s*["']username_available["']/);
  });
});
