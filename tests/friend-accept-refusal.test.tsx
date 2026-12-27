// @vitest-environment jsdom
// #240 — accepting a friend request treated "no error" as "it happened". PostgREST answers an UPDATE
// that matches no row with error: null, so a request answered elsewhere, or a refused update, still
// flipped the UI to "friends" while the row was pending, and neither side ever saw the acceptance.
//
// These tests render the real profile header inside the real toast provider and assert what the user
// would see: the request still shown as pending, no friends state, and the honest message on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const h = vi.hoisted(() => ({
  from: vi.fn(),
  acceptResult: { data: [{ requester_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  // The state a later read of the friendship row returns. The zero-row case re-reads, so this is how
  // a test says what the database actually holds after the request was answered elsewhere.
  laterRow: null as unknown,
  reads: 0,
}));

vi.mock("next/navigation", () => {
  const router = { replace: () => {}, push: () => {}, back: () => {}, refresh: () => {} };
  return { useRouter: () => router };
});
vi.mock("@/i18n/navigation", () => {
  // #47/#64: the profile hook redirects through next-intl's router, which prefixes the locale.
  const router = { replace: () => {}, push: () => {}, back: () => {}, refresh: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile", Link: "a" };
});

// The catalogs are not loaded here: every t() returns its key, so the assertions name the exact key the
// screen asked for. The words themselves are checked against both catalogs at the bottom of the file.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "11111111-2222-3333-4444-555555555555" } },
        error: null,
      }),
    },
    from: h.from,
    rpc: async () => ({ data: null, error: null }),
  };
  return { createClient: () => client };
});

import { ToastProvider } from "@/providers/toast-provider";
import { useProfile } from "@/hooks/use-profile";
import { ProfileInfoCard } from "@/app/[locale]/dashboard/profile/_components/profile-info-card";

const PROFILE = {
  id: THEM,
  username: "bob",
  full_name: "Bob",
  display_name: "Bob",
  avatar_url: "",
  bio: "",
  created_at: "2026-12-01T00:00:00Z",
  is_public: true,
};

const PENDING_ROW = { id: "f-1", status: "pending", requester_id: THEM, receiver_id: ME };

type Call = { method: string; args: unknown[] };

function makeChain(table: string) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of ["select", "eq", "or", "in", "update", "delete", "insert", "upsert", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    const methods = calls.map((c) => c.method);

    if (table === "friendships" && methods.includes("update")) {
      // PostgREST returns no body unless the write asks for the affected rows, so an update without
      // .select() reports nothing. The mock keeps that shape, which is what makes removing the
      // .select() fail a test rather than pass one.
      const result = methods.includes("select") ? h.acceptResult : { data: null, error: null };
      return Promise.resolve(result).then(resolve);
    }
    if (table === "friendships") {
      h.reads += 1;
      const row = h.reads === 1 ? PENDING_ROW : h.laterRow;
      return Promise.resolve({ data: row, error: null }).then(resolve);
    }
    if (table === "profiles") return Promise.resolve({ data: PROFILE, error: null }).then(resolve);

    return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
  };

  return chain;
}

function ProfileSurface() {
  const profile = useProfile({ userId: THEM });

  if (!profile.profile) return <p>loading</p>;

  return (
    <ProfileInfoCard
      profile={profile.profile}
      isOwnProfile={false}
      friendStatus={profile.friendStatus}
      friendshipDirection={profile.friendshipDirection}
      isProcessing={profile.isProcessing}
      onAddFriend={profile.handleAddFriend}
      onCancelRequest={profile.handleCancelRequest}
      onAcceptRequest={profile.handleAcceptRequest}
      onShareProfile={() => {}}
    />
  );
}

async function acceptThroughTheHeader() {
  render(
    <ToastProvider>
      <ProfileSurface />
    </ToastProvider>
  );

  const accept = await screen.findByText("accept");
  fireEvent.click(accept);
}

beforeEach(() => {
  h.from.mockReset();
  h.reads = 0;
  h.laterRow = PENDING_ROW;
  h.acceptResult = { data: [{ requester_id: THEM }], error: null };
  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

describe("#240 accept friend request, as the user sees it", () => {
  it("re-reads the true state when the update matched no row, and says so without claiming one", async () => {
    // The request was accepted elsewhere a moment ago, so nothing was pending: the update matched no
    // row. The screen must end up showing what the database holds, not the accept control it started
    // with, and the message must not claim the request is still pending.
    h.acceptResult = { data: [], error: null };
    h.laterRow = { ...PENDING_ROW, status: "accepted" };

    await acceptThroughTheHeader();

    await waitFor(() => expect(screen.getByText("friends")).toBeTruthy());
    expect(screen.queryByText("accept")).toBeNull();
    expect(screen.getByText("profile.acceptRefused")).toBeTruthy();
  });

  it("shows the add-friend state when the re-read finds the request gone", async () => {
    h.acceptResult = { data: [], error: null };
    h.laterRow = null;

    await acceptThroughTheHeader();

    await waitFor(() => expect(screen.getByText("addFriend")).toBeTruthy());
    expect(screen.queryByText("accept")).toBeNull();
    expect(screen.queryByText("friends")).toBeNull();
    expect(screen.getByText("profile.acceptRefused")).toBeTruthy();
  });

  it.each(["en", "ar"])("does not claim the request is still pending in the %s message", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    const value = messages.toasts.profile.acceptRefused as string;
    // Zero rows means the row was not pending; saying it still is would be a claim the code cannot make.
    expect(value).not.toMatch(/still pending|still there|لا يزال معلّق|لا تزال موجودة/i);
    expect(value).toMatch(/refresh|حدّث/i);
  });

  it("shows the two as friends only when a row was actually accepted", async () => {
    await acceptThroughTheHeader();

    await waitFor(() => expect(screen.getByText("friends")).toBeTruthy());
    expect(screen.queryByText("accept")).toBeNull();
    expect(screen.queryByText("profile.acceptRefused")).toBeNull();
  });

  it("keeps the request pending and shows the error when the update came back with an error", async () => {
    h.acceptResult = { data: null, error: { message: "permission denied for table friendships" } };

    await acceptThroughTheHeader();

    await waitFor(() => expect(screen.getByText("profile.acceptFailed")).toBeTruthy());
    expect(screen.queryByText("friends")).toBeNull();
    expect(screen.getByText("accept")).toBeTruthy();
  });

  it.each(["en", "ar"])("has both messages in the %s catalog", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    for (const key of ["acceptFailed", "acceptRefused"]) {
      expect(typeof messages.toasts.profile[key], `${locale}: ${key}`).toBe("string");
    }
  });
});
