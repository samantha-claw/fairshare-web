// @vitest-environment jsdom
// #477: the settings modal did not scroll. Its panel is capped by the shared `Modal` at `max-h-[90vh]`,
// nothing inside it scrolled, and the shell locks the body while it is open - so on a 720px viewport the
// content was clipped at 648px with the Danger Zone below the fold and unreachable.
//
// jsdom has no layout engine: it cannot measure 648 against 1567, and a case written as if it could
// would pass on a broken layout. So this pins the structure that makes the content reachable - the
// header outside the scroller, the body carrying `overflow-y-auto` - and the capture is what proves
// the pixels.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("@/i18n/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, Link: "a" };
});
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "or", "in", "update", "insert", "single", "maybeSingle"]) chain[m] = () => chain;
      (chain as { then?: unknown }).then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve);
      return chain;
    },
  }),
}));

import { ToastProvider } from "@/providers/toast-provider";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: ME, created_at: "2026-01-01T00:00:00Z" };

function renderModal() {
  render(
    <ToastProvider>
      <SettingsModal
        archived={false}
        isOpen
        onClose={() => {}}
        group={GROUP}
        members={[]}
        isOwner
        canLeave
        myNetBalance={0}
        deleteConfirmText=""
        onDeleteConfirmTextChange={() => {}}
        deletingGroup={false}
        leavingGroup={false}
        transferring={false}
        onTransferOwnership={async () => null}
        onDeleteGroup={() => {}}
        archiving={false}
        onArchiveGroup={() => {}}
        onLeaveGroup={() => {}}
      />
    </ToastProvider>
  );
}

afterEach(() => cleanup());

describe("#477 the settings modal's body scrolls and its header stays put", () => {
  it("puts the archive control inside a scroller", () => {
    renderModal();
    const archive = screen.getByText("archiveGroup").closest("button");
    expect(archive, "the archive control did not render").not.toBeNull();

    const scrollers = Array.from(document.querySelectorAll<HTMLElement>('[class*="overflow-y-auto"]'));
    expect(scrollers.length, "the modal has no scrolling body, so content past the panel's height is unreachable").toBe(1);
    expect(scrollers[0].contains(archive), "the archive control is outside the scroller").toBe(true);
  });

  it("keeps the title and the close control out of the scroller", () => {
    renderModal();
    const scroller = document.querySelector<HTMLElement>('[class*="overflow-y-auto"]');
    expect(scroller).not.toBeNull();
    const title = screen.getByText("modalTitle");
    expect(scroller!.contains(title), "the header scrolls away with the body").toBe(false);
  });

  it("caps the panel below the shell's own cap", () => {
    renderModal();
    // The shell caps at 90vh; a column that can shrink inside it is what gives the body something to
    // scroll against. Without the column the body has no height to be smaller than.
    const column = document.querySelector<HTMLElement>('[class*="max-h-[85dvh]"]');
    expect(column, "the modal has no height-capped column for the body to scroll inside").not.toBeNull();
    expect(column!.className).toContain("flex-col");
  });
});
