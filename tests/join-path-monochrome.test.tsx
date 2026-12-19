// @vitest-environment jsdom
// Slice 1 of the Stage 4 monochrome sweep: the join path, meaning the confirm modal and the /join
// page's own notice. The QR scanner modal is deliberately NOT here: it is a camera viewfinder, and
// LEAD ruled that its status colours (detected, decode error, permission denied) stay functional
// rather than becoming theme tokens.
//
// The sweep renders every state the modal can reach, not just the resting one. #351 taught that
// lesson the expensive way: a palette red lived inside the adopted primitive, on a branch behind a
// click, while the file's own classes were clean.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const push = vi.fn();
const replace = vi.fn();

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push, replace, refresh: vi.fn() }),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));

import { createClient } from "@/lib/supabase/client";
import { JoinGroupConfirmModal } from "@/components/modals/join-group-confirm-modal";
import { JoinInvitePage } from "@/components/join/join-invite-page";

// Saturated hue families only. Neutral greys are not the target of this sweep: the shared Modal's
// scrim is `bg-gray-900/60`, which is a dimmer, not a colour, and tokenising it is a different
// decision than the one LEAD ruled on.
const SATURATED =
  /\b(bg|text|border|from|to|via|ring|shadow)-(blue|emerald|purple|orange|green|red|amber|indigo|teal|pink)-(50|100|200|500|600|700|900)\b/;

type Preview = { id: string; name: string; currency?: string; owner_display_name?: string; member_count?: number };

function builder(result: { data: unknown; error: unknown; count?: number | null }) {
  // Supabase's builder is chainable and thenable: `select().eq().eq().maybeSingle()`, and also
  // `await select("*", { count: "exact" }).eq(...)`. The fake has to be both, or the component's
  // second query silently throws into its catch block and every state renders as "error".
  const b = {
    select: () => b,
    eq: () => b,
    in: () => b,
    maybeSingle: async () => result,
    single: async () => result,
    then: (resolve: (value: typeof result) => unknown) => resolve(result),
  };
  return b;
}

function client(opts: {
  user?: { id: string } | null;
  existing?: { user_id: string } | null;
  preview?: Preview | null;
  rpcError?: { message: string } | null;
}) {
  const rows = { data: opts.existing ?? null, error: null, count: null };
  return {
    auth: {
      getUser: async () => ({ data: { user: opts.user === undefined ? { id: "u1" } : opts.user } }),
    },
    from: () => builder(rows),
    rpc: async () => ({ data: opts.preview ?? null, error: opts.rpcError ?? null }),
  };
}

// The primitive's own interaction treatment is what separates "renders through Button" from "a class
// string that looks like Button". The first version of this file asserted only the variant's colours,
// and the invite page's raw <button> carried exactly those, so reverting it survived.
const isPrimitivePrimary = (c: string) =>
  /\bbg-text-primary\b/.test(c) && /\btext-surface\b/.test(c) && /active:scale-\[0\.98\]/.test(c);

function saturated(container: HTMLElement) {
  const offenders: string[] = [];
  for (const el of Array.from(container.querySelectorAll("*"))) {
    const className = typeof el.className === "string" ? el.className : "";
    if (SATURATED.test(className)) offenders.push(className);
  }
  return offenders;
}

function useClient(opts: Parameters<typeof client>[0]) {
  vi.mocked(createClient).mockReturnValue(client(opts) as unknown as ReturnType<typeof createClient>);
}

const base = { isOpen: true, onClose: () => {}, groupId: "g1", token: "tok" };

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
});

afterEach(cleanup);

describe("the join path is monochrome", () => {
  it("renders the ready state with a primitive primary CTA and no saturated colour", async () => {
    useClient({ preview: { id: "g1", name: "Flat 4B", currency: "USD", owner_display_name: "Sam", member_count: 3 } });
    const { container } = render(<JoinGroupConfirmModal {...base} />);

    await screen.findByText("joinGroupTitle");

    expect(saturated(container)).toEqual([]);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    // the primitive's primary variant, which is what replaced the indigo to blue gradient
    expect(buttons.some(isPrimitivePrimary)).toBe(true);
    expect(buttons.some((c) => /bg-gradient-to/.test(c))).toBe(false);
    // and the verified-invite badge rides the positive token
    expect(container.querySelector(".bg-positive-bg")).toBeTruthy();
  });

  it("keeps the already-member action legible in both themes", async () => {
    // The raw button here was `bg-text-primary` with `text-white`: in the dark theme --text-primary
    // is near-white, so white text sat on a near-white fill. The primitive's primary pairs the fill
    // with `text-surface`, which is the same token in the opposite role.
    useClient({
      existing: { user_id: "u1" },
      preview: { id: "g1", name: "Flat 4B", currency: "USD", owner_display_name: "Sam", member_count: 3 },
    });
    const { container } = render(<JoinGroupConfirmModal {...base} />);

    await screen.findByText("alreadyMember");

    expect(saturated(container)).toEqual([]);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\btext-white\b/.test(c))).toBe(false);
    expect(buttons.some(isPrimitivePrimary)).toBe(true);
  });

  it("shows an invalid invite on a neutral well rather than amber", async () => {
    useClient({ rpcError: { message: "Invalid token" } });
    const { container } = render(<JoinGroupConfirmModal {...base} />);

    await screen.findByText("invalidInvite");

    expect(saturated(container)).toEqual([]);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\bborder-border\b/.test(c) && /\bbg-surface\b/.test(c))).toBe(true);
  });

  it("reports a failed preview on the negative token, not a palette red", async () => {
    useClient({ user: null });
    const { container } = render(<JoinGroupConfirmModal {...base} />);

    await screen.findByText("unableToJoin");

    expect(saturated(container)).toEqual([]);
    expect(container.querySelector(".bg-negative-bg")).toBeTruthy();
    expect(container.querySelector(".text-negative")).toBeTruthy();
  });

  it("draws the incomplete invite page's only action with the primitive", () => {
    useClient({});
    const { container } = render(<JoinInvitePage />);

    expect(saturated(container)).toEqual([]);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some(isPrimitivePrimary)).toBe(true);
    expect(screen.getByText("backToGroups")).toBeTruthy();
  });
});
