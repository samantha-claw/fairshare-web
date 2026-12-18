// @vitest-environment jsdom
// The two readers that used to gate `?next=` on a leading "/" (#29). These exercise the real hook:
// sign in or sign up against a stubbed Supabase client, then assert where the router was sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => {
  // #47: the hook redirects through next-intl's router, which prefixes the active locale. The same
  // spies are kept so the assertions about where the user was sent still hold.
  const router = { push: h.push, replace: vi.fn(), refresh: h.refresh };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/x", Link: "a" };
});

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { signInWithPassword: h.signInWithPassword, signUp: h.signUp, signOut: h.signOut },
    // #62: signUp checks the username is still free before creating the account, through the one
    // function that can answer before a session exists. `true` means the name is free.
    rpc: async () => ({ data: true, error: null }),
  }),
}));

import { useAuth } from "@/hooks/use-auth";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";
const INVITE = `/join?id=${GROUP}&token=${TOKEN}`;

/** Put the page on /en/login with the given query string, the way a real hop arrives. */
function arriveAt(search: string) {
  window.history.replaceState({}, "", `/en/login${search}`);
}

beforeEach(() => {
  h.push.mockReset();
  h.signOut.mockReset();
  h.signOut.mockResolvedValue({ error: null });
  h.refresh.mockReset();
  h.signInWithPassword.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
  h.signUp.mockResolvedValue({
    data: { user: { id: "u-1" }, session: { access_token: "test" } },
    error: null,
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

async function signIn() {
  const { result } = renderHook(() => useAuth());
  await act(async () => {
    await result.current.signIn({ email: "tester@fairshare.test", password: "secret123" });
  });
}

async function signUp() {
  const { result } = renderHook(() => useAuth());
  await act(async () => {
    await result.current.signUp({
      email: "tester@fairshare.test",
      password: "secret123",
      confirmPassword: "secret123",
      username: "tester",
      fullName: "Test Er",
    });
  });
}

describe("sign-in follows only a same-origin next (#29)", () => {
  it("goes to the dashboard with no next at all", async () => {
    arriveAt("");
    await signIn();
    expect(h.push).toHaveBeenCalledWith("/dashboard");
  });

  it.each([
    ["//evil.example", "?next=%2F%2Fevil.example"],
    ["/\\evil.example", "?next=%2F%5Cevil.example"],
    ["https://evil.example", "?next=https%3A%2F%2Fevil.example"],
    ["javascript:alert(1)", "?next=javascript%3Aalert(1)"],
    ["/%2F%2Fevil.example", "?next=%2F%252F%252Fevil.example"],
  ])("refuses %s", async (_label, search) => {
    arriveAt(search);
    await signIn();
    expect(h.push).toHaveBeenCalledWith("/dashboard");
    expect(h.push).toHaveBeenCalledTimes(1);
  });

  it("still returns to the invite link from #45, query and all", async () => {
    arriveAt(`?next=${encodeURIComponent(INVITE)}`);
    await signIn();
    expect(h.push).toHaveBeenCalledWith(INVITE);
  });

  it("still returns to an Arabic invite link", async () => {
    arriveAt(`?next=${encodeURIComponent(`/ar${INVITE}`)}`);
    await signIn();
    expect(h.push).toHaveBeenCalledWith(`/ar${INVITE}`);
  });
});

describe("sign-up follows only a same-origin next (#29)", () => {
  it("refuses a protocol-relative next", async () => {
    arriveAt("?next=%2F%2Fevil.example");
    await signUp();
    expect(h.push).toHaveBeenCalledWith("/dashboard");
  });

  it("refuses a backslash next", async () => {
    arriveAt("?next=%2F%5Cevil.example");
    await signUp();
    expect(h.push).toHaveBeenCalledWith("/dashboard");
  });

  it("refuses an absolute next", async () => {
    arriveAt("?next=https%3A%2F%2Fevil.example");
    await signUp();
    expect(h.push).toHaveBeenCalledWith("/dashboard");
  });

  it("still returns to the invite link", async () => {
    arriveAt(`?next=${encodeURIComponent(INVITE)}`);
    await signUp();
    expect(h.push).toHaveBeenCalledWith(INVITE);
  });
});

describe("#47 sign-out keeps the locale and the place", () => {
  it("sends a locale-less login path carrying where the user was", async () => {
    window.history.replaceState({}, "", "/en/dashboard/groups/x?tab=expenses");
    const { result } = renderHook(() => useAuth());

    await act(async () => {
      await result.current.signOut();
    });

    const target = `/login?next=${encodeURIComponent("/dashboard/groups/x?tab=expenses")}`;
    expect(h.push).toHaveBeenCalledWith(target);
  });
});
