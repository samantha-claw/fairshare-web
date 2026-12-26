// @vitest-environment jsdom
// #477: archiving is permanent - the merged SQL ships no un-archive - and the control used to be a
// single press gated only on `archiving`. An owner could freeze a group that held nothing but
// expenses, one they could still have emptied and deleted, with one click and no confirmation. The
// original ruling covered only groups holding a settled settlement.
//
// These pin the two-step and the words of the second step: the first press only opens the confirm, the
// confirm calls the action, and cancelling leaves the group alone. A test that asserted the sentence
// exists somewhere in the file would pass while the first press still archived.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

// Every t() returns its key, so the assertions name the exact key the screen asked for; the words
// themselves are checked in both catalogues by tests/translation-keys.test.ts and below.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "or", "in", "update", "insert", "single", "maybeSingle"]) {
    chain[method] = () => chain;
  }
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve({ data: null, error: null }).then(resolve);
  return { createClient: () => ({ from: () => chain, rpc: async () => ({ data: null, error: null }) }) };
});

import { ToastProvider } from "@/providers/toast-provider";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: ME, created_at: "2026-01-01T00:00:00Z" };

function renderModal(onArchiveGroup: () => void) {
  render(
    <ToastProvider>
    <SettingsModal
      isOpen
      onClose={() => {}}
      group={GROUP}
      members={[]}
      isOwner
      canLeave={false}
      myNetBalance={0}
      deleteConfirmText=""
      onDeleteConfirmTextChange={() => {}}
      deletingGroup={false}
      leavingGroup={false}
      transferring={false}
      onTransferOwnership={async () => null}
      onDeleteGroup={() => {}}
      archiving={false}
      onArchiveGroup={onArchiveGroup}
      onLeaveGroup={() => {}}
    />
    </ToastProvider>
  );
}

afterEach(() => cleanup());

describe("#477 archiving asks before it acts", () => {
  it("does not archive on the first press, and says what the press would do", () => {
    const onArchiveGroup = vi.fn();
    renderModal(onArchiveGroup);

    fireEvent.click(screen.getByText("archiveGroup"));

    expect(onArchiveGroup, "the first press archived the group").not.toHaveBeenCalled();
    expect(screen.getByText("archiveConfirm"), "the confirm sentence never appeared").toBeTruthy();
    expect(screen.getByText("archiveConfirmAction")).toBeTruthy();
    expect(screen.getByText("archiveCancel")).toBeTruthy();
  });

  it("archives once the confirm is pressed", () => {
    const onArchiveGroup = vi.fn();
    renderModal(onArchiveGroup);

    fireEvent.click(screen.getByText("archiveGroup"));
    fireEvent.click(screen.getByText("archiveConfirmAction"));

    expect(onArchiveGroup).toHaveBeenCalledTimes(1);
  });

  it("leaves the group alone when the reader backs out", () => {
    const onArchiveGroup = vi.fn();
    renderModal(onArchiveGroup);

    fireEvent.click(screen.getByText("archiveGroup"));
    fireEvent.click(screen.getByText("archiveCancel"));

    expect(onArchiveGroup).not.toHaveBeenCalled();
    expect(screen.queryByText("archiveConfirm"), "the confirm stayed open").toBeNull();
    expect(screen.getByText("archiveGroup")).toBeTruthy();
  });

  it("states permanence in both catalogues, because the SQL cannot undo it", () => {
    for (const locale of ["en", "ar"]) {
      const messages = JSON.parse(
        require("node:fs").readFileSync(require("node:path").join(process.cwd(), "messages", `${locale}.json`), "utf8")
      );
      const sentence: string = messages.groupSettings.archiveConfirm;
      expect(typeof sentence, `${locale}.json has no groupSettings.archiveConfirm`).toBe("string");
      expect(sentence.length, `${locale}.json's confirm is too short to say anything`).toBeGreaterThan(40);
      expect(messages.groupSettings.archiveConfirmAction, `${locale}.json has no confirm label`).toBeTruthy();
      expect(messages.groupSettings.archiveCancel, `${locale}.json has no cancel label`).toBeTruthy();
    }
  });
});
