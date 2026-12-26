// @vitest-environment jsdom
// #477, DB's two remaining blockers: a surface that can still write to an archived group.
//
// 5. `P0256` was mapped in expenses, settlements and members but not in settings, invite or data, so a
//    tab opened before the archive landed on generic copy there.
// 6. The settings modal was never told the group was archived, so a modal already open when the row
//    changed kept live delete, archive and leave controls.
//
// Both are pinned here against the thing that makes them true: the hook's transfer refusal sentence,
// and the modal's buttons when it is handed `archived`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderHook } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  rpcError: null as null | { code: string; message: string },
}));

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router };
});

vi.mock("@/i18n/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, Link: "a" };
});

// t() returns its key, so the assertion names the key the screen asked for.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async () => ({ data: null, error: h.rpcError }),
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
import { useGroupSettings } from "@/hooks/group/use-group-settings";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: ME, created_at: "2026-01-01T00:00:00Z" };

function renderModal(archived: boolean, overrides: Record<string, unknown> = {}) {
  render(
    <ToastProvider>
      <SettingsModal
        archived={archived}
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
        {...overrides}
      />
    </ToastProvider>
  );
}

afterEach(() => {
  cleanup();
  h.rpcError = null;
});

describe("#477 a modal left open across an archive cannot write", () => {
  it("disables the archive control on an archived group", () => {
    renderModal(true);
    const archive = screen.getByText("archiveGroup").closest("button");
    expect(archive, "the archive button is gone rather than disabled").not.toBeNull();
    expect((archive as HTMLButtonElement).disabled, "archive is still pressable").toBe(true);
  });

  it("leaves it pressable on an active group", () => {
    renderModal(false);
    expect((screen.getByText("archiveGroup").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables leave on an archived group, and leaves it pressable on an active one", () => {
    // The leave control lives in the non-owner branch, so the reader here is a member, not the owner.
    const leaveButton = () =>
      screen.getAllByText("leaveGroup").map((el) => el.closest("button")).find(Boolean) as HTMLButtonElement;
    renderModal(true, { isOwner: false, canLeave: true });
    expect(leaveButton().disabled, "leaving an archived group is still pressable").toBe(true);
    cleanup();
    renderModal(false, { isOwner: false, canLeave: true });
    expect(leaveButton().disabled).toBe(false);
  });
});

describe("#477 a settings write on an archived group says so", () => {
  it("maps P0256 to the archive sentence instead of the generic refusal", async () => {
    h.rpcError = { code: "P0256", message: "Group is archived" };
    const { result } = renderHook(() => useGroupSettings(GROUP_ID, GROUP as never, ME, []), {
      wrapper: ToastProvider,
    });

    await act(async () => {
      await result.current.handleTransferOwnership("someone-else");
    });

    // The catalogue mock returns the bare key, so "archivedReadOnly" is the groupSettings key asked for.
    expect(result.current.transferError, "a P0256 transfer refusal fell through to the generic copy").toBe(
      "archivedReadOnly"
    );
  });
});
