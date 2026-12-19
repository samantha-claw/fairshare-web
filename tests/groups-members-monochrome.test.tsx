// @vitest-environment jsdom
// Stage 4 slice 2: group creation and group membership. LEAD's ruling was that a green run must not
// read as a blanket, so this file uses a wider matcher than #353's and says exactly what it covers.
//
// Two checks, because they catch different things:
//   1. A source-level scan of the five files this slice owns, for ANY palette utility of any family
//      at any step, including arbitrary-value colour syntax. That is the guard that would have
//      caught `bg-gray-200` and `hover:border-gray-300`, which a chromatic-only matcher misses and
//      which are exactly the light-mode leftovers a dark-only sweep is meant to remove.
//   2. A rendered scan of the three components, for chromatic colour only, because the shared Modal
//      legitimately draws its scrim with `bg-gray-900/60` and that is not this slice's to change.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { MembersCard } from "@/app/[locale]/dashboard/groups/[id]/_components/members-card";
import { AddMemberModal } from "@/app/[locale]/dashboard/groups/[id]/_components/add-member-modal";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const root = join(__dirname, "..");
const OWNED = [
  "app/[locale]/dashboard/groups/new/page.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/settings-modal.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/members-card.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx",
];

// Every hue family Tailwind ships, at any step, plus arbitrary-value colour syntax. Neutral families
// are included on purpose in the source scan: they are how a light-mode leftover hides.
const FAMILIES =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const UTILITY =
  "bg|text|border|border-[trblxyse]|from|via|to|ring|ring-offset|shadow|placeholder|fill|stroke|decoration|outline|divide|accent|caret";
const PALETTE_ANY = new RegExp(`\\b(?:${UTILITY})-(?:${FAMILIES})-\\d{2,3}\\b`, "g");
const PALETTE_ARBITRARY = new RegExp(`\\b(?:${UTILITY})-(?:${FAMILIES})-\\[`, "g");
const CHROMATIC_ANY = new RegExp(
  `\\b(?:${UTILITY})-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:\\d{2,3}|\\[)`,
  "g"
);

function stripComments(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

// One exclusion, named rather than silent: the shared `components/ui/avatar.tsx` paints its
// initials fallback with a violet gradient, and it is rendered inside these surfaces without being
// one of the five files this slice owns. It is a real find, it belongs to its own slice, and the
// assertion below proves the exclusion is still live instead of quietly covering nothing.
const AVATAR_FALLBACK = /^(from-violet-400|to-violet-600)$/;

function chromaticIn(container: HTMLElement) {
  const offenders: string[] = [];
  for (const el of Array.from(container.querySelectorAll("*"))) {
    const className = typeof el.className === "string" ? el.className : "";
    const hits = className.match(CHROMATIC_ANY);
    if (hits) offenders.push(...hits);
  }
  return offenders;
}

function chromaticOutsideAvatar(container: HTMLElement) {
  const all = chromaticIn(container);
  return {
    ours: all.filter((c) => !AVATAR_FALLBACK.test(c)),
    avatar: all.filter((c) => AVATAR_FALLBACK.test(c)),
  };
}

const member = { id: "m1", display_name: "Sam", full_name: "Sam Lee", username: "sam", avatar_url: null };
const group = { id: "g1", name: "Flat 4B", owner_id: "m1", currency: "USD", created_at: "2026-12-01T00:00:00Z" };

afterEach(cleanup);

describe("the group and membership surfaces carry no palette colour", () => {
  it.each(OWNED)("%s uses no palette utility of any family at any step", (rel) => {
    const source = stripComments(readFileSync(join(root, rel), "utf8"));
    const offenders = [...(source.match(PALETTE_ANY) ?? []), ...(source.match(PALETTE_ARBITRARY) ?? [])];
    expect(offenders, `palette utilities still present in ${rel}: ${[...new Set(offenders)].join(", ")}`).toEqual([]);
  });

  it("members card renders on tokens, with the add action on the primitive", () => {
    const { container } = render(
      <MembersCard
        members={[member as never, { ...member, id: "m2", username: "kim", display_name: "Kim" } as never]}
        group={group as never}
        isOwner
        onOpenAddModal={() => {}}
        onRemoveMember={() => {}}
      />
    );
    const { ours, avatar } = chromaticOutsideAvatar(container);
    expect(ours).toEqual([]);
    // the exclusion is live: the shared avatar really does render a palette gradient here
    expect(avatar.length).toBeGreaterThan(0);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\bbg-text-primary\b/.test(c) && /active:scale-\[0\.98\]/.test(c))).toBe(true);
  });

  it("add-member modal renders on tokens, with the add action on the primitive", () => {
    const { container } = render(
      <AddMemberModal
        isOpen
        onClose={() => {}}
        invitableFriends={[
          { friend_id: "f1", friend_display_name: "Kim", friend_full_name: "Kim O", friend_username: "kim", friend_avatar_url: null } as never,
        ]}
        loadingFriends={false}
        addingMember={null}
        searchTerm=""
        onSearchTermChange={() => {}}
        onAddMember={() => {}}
      />
    );
    expect(chromaticOutsideAvatar(container).ours).toEqual([]);
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\bbg-text-primary\b/.test(c) && /active:scale-\[0\.98\]/.test(c))).toBe(true);
  });

  it("settings modal renders its danger zone on tokens", () => {
    const { container } = render(
      <SettingsModal
        isOpen
        onClose={() => {}}
        group={group as never}
        members={[member as never]}
        isOwner
        canLeave
        myNetBalance={0}
        deleteConfirmText=""
        onDeleteConfirmTextChange={() => {}}
        deletingGroup={false}
        leavingGroup={false}
        onDeleteGroup={() => {}}
        onLeaveGroup={() => {}}
      />
    );
    expect(chromaticIn(container)).toEqual([]);
    // the destructive actions ride the primitive's danger variant, which is the negative token
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\bbg-negative\b/.test(c))).toBe(true);
  });

  it("the add-member search field takes focus on the theme's border, not a blue ring", () => {
    const { container } = render(
      <AddMemberModal
        isOpen
        onClose={() => {}}
        invitableFriends={[]}
        loadingFriends={false}
        addingMember={null}
        searchTerm=""
        onSearchTermChange={() => {}}
        onAddMember={() => {}}
      />
    );
    const input = container.querySelector("input[type=text]") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "ki" } });
    // The token changed once already: the sweep first landed on `ring-border-2`, which is a grey
    // but only 1.53:1 on white, so the field's focus became invisible. What matters is not which
    // token it is but that the ring clears 3:1 - `tests/focus-ring-contrast.test.ts` measures that
    // for every focus token in these files, in both themes. This line only pins the pair the fix
    // chose, so a later edit cannot quietly go back to a ring that measures as nothing.
    expect(input.className).toContain("focus:ring-text-secondary");
    expect(input.className).not.toMatch(/focus:ring-(blue|border|border-2)/);
  });
});
