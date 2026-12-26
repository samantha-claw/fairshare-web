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
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderHook } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  rpcError: null as null | { code: string; message: string },
  // Which function refuses. Every other rpc answers with `readData`, so a component's mount read can
  // succeed while the write it makes afterwards is the one under test.
  failOn: null as null | string,
  readData: null as unknown,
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
    rpc: async (fn: string) =>
      h.failOn && fn === h.failOn ? { data: null, error: h.rpcError } : { data: h.readData, error: null },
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
import { CurrencySetting } from "@/app/[locale]/dashboard/groups/[id]/_components/currency-setting";
import { DescriptionSetting } from "@/app/[locale]/dashboard/groups/[id]/_components/description-setting";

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
  h.failOn = null;
  h.readData = null;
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
    h.failOn = "transfer_group_ownership";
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

// The last two writers inside the modal. Both are disabled when the modal is handed `archived`, so the
// only way to reach them is a modal opened before the archive - the same scenario as blocker 5 - and
// there they used to land on generic copy.
describe("#477 the currency and description controls name the archive too", () => {
  it("maps P0256 from change_group_currency to the archive sentence", async () => {
    h.readData = false; // group_currency_locked: unlocked, so the select is live
    h.failOn = "change_group_currency";
    h.rpcError = { code: "P0256", message: "Group is archived" };

    render(<CurrencySetting groupId={GROUP_ID} currency="USD" />);
    const select = (await waitFor(() => {
      const el = document.getElementById("group-currency") as HTMLSelectElement | null;
      expect(el, "the currency select never rendered").not.toBeNull();
      expect((el as HTMLSelectElement).disabled, "the select is disabled, so no write was attempted").toBe(false);
      return el;
    })) as HTMLSelectElement;

    fireEvent.change(select, { target: { value: "EUR" } });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent, "a P0256 currency refusal fell through to the generic copy").toBe("archivedReadOnly");
  });

  it("maps P0256 from update_group_description to the archive sentence", async () => {
    h.failOn = "update_group_description";
    h.rpcError = { code: "P0256", message: "Group is archived" };

    render(<DescriptionSetting groupId={GROUP_ID} description="before" />);
    const field = document.getElementById("group-description-edit") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "after" } });
    fireEvent.click(screen.getByText("descriptionSave"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent, "a P0256 description refusal fell through to the generic copy").toBe(
      "archivedReadOnly"
    );
  });
});
