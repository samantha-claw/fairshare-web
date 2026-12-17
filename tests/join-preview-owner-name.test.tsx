// @vitest-environment jsdom
// #275 - a non-member opening a valid invite link saw "Created by Unknown" for an owner whose name
// the rest of the app shows normally. The modal called `get_group_preview_with_token`, which already
// returns `owner_display_name` because it is the only thing allowed to show it to a non-member, and
// then ignored that field and read `profiles` itself. RLS refuses that read before the join, so the
// name fell back to "Unknown" on a screen the RPC had already answered.
//
// The mock below is the important part of this test: `profiles` returns nothing, exactly as RLS
// returns nothing, so a version of the modal that reads the table cannot pass.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const h = vi.hoisted(() => ({
  rpcResult: null as Record<string, unknown> | null,
  profileResult: null as { display_name?: string } | null,
  /** What the client-side count on `group_members` answers - 0 for a non-member, as RLS does. */
  clientMemberCount: 0,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: h.rpcResult, error: null }),
    from: (table: string) => {
      const result =
        table === "profiles"
          ? { data: h.profileResult, error: null }
          : { data: null, error: null, count: h.clientMemberCount };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => result,
        single: async () => result,
        then: (done: (value: unknown) => unknown) => Promise.resolve(result).then(done),
      };
      return chain;
    },
  }),
}));

import { JoinGroupConfirmModal } from "@/components/modals/join-group-confirm-modal";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function renderModal(locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <JoinGroupConfirmModal isOpen onClose={vi.fn()} groupId="g1" token="11111111-2222-3333-4444-555555555555" />
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  cleanup();
  h.rpcResult = null;
  h.profileResult = null;
  h.clientMemberCount = 0;
});

describe("#275 the invite preview's owner name", () => {
  it("shows the owner the RPC named, even though the profiles read is refused", async () => {
    h.rpcResult = {
      id: "g1",
      name: "Flat 3",
      currency: "USD",
      owner_id: "u9",
      owner_display_name: "Nour",
      owner_avatar_url: "",
    };
    // What RLS gives a non-member: nothing.
    h.profileResult = null;

    renderModal("en");

    await waitFor(() => expect(screen.getByText(/Nour/)).toBeTruthy());
    expect(screen.queryByText(/Unknown/)).toBeNull();
  });

  it("shows the member count the RPC returned, not the zero a non-member's own query answers", async () => {
    h.rpcResult = {
      id: "g1",
      name: "Flat 3",
      currency: "USD",
      owner_id: "u9",
      owner_display_name: "Nour",
      owner_avatar_url: "",
      member_count: 3,
    };
    h.clientMemberCount = 0;

    renderModal("en");

    // "3 members", from the RPC. The old screen said "No members yet" for this same group.
    await waitFor(() => expect(screen.getByText(/3 members/)).toBeTruthy());
    expect(screen.queryByText(/No members yet/)).toBeNull();
  });

  it("falls back to the client count only when the RPC does not return one", async () => {
    h.rpcResult = {
      id: "g1",
      name: "Flat 3",
      currency: "USD",
      owner_id: "u9",
      owner_display_name: "Nour",
      owner_avatar_url: "",
    };
    h.clientMemberCount = 2;

    renderModal("en");

    await waitFor(() => expect(screen.getByText(/2 members/)).toBeTruthy());
  });

  it("treats a null count from the RPC as no count rather than as zero members", async () => {
    h.rpcResult = {
      id: "g1",
      name: "Flat 3",
      currency: "USD",
      owner_id: "u9",
      owner_display_name: "Nour",
      owner_avatar_url: "",
      member_count: null,
    };
    h.clientMemberCount = 4;

    renderModal("en");

    await waitFor(() => expect(screen.getByText(/4 members/)).toBeTruthy());
  });

  it("falls back to the unknown-owner wording only when the RPC has no name either", async () => {
    h.rpcResult = {
      id: "g1",
      name: "Flat 3",
      currency: "USD",
      owner_id: "u9",
      owner_display_name: "",
      owner_avatar_url: "",
    };
    h.profileResult = null;

    renderModal("en");

    const copy = messages("en").joinGroupConfirmModal;
    await waitFor(() => expect(screen.getByText(new RegExp(copy.unknownOwner))).toBeTruthy());
  });
});
