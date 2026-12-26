// @vitest-environment jsdom
// #240 — the group delete treated "no error" as "it happened". PostgREST answers a DELETE that matches
// no row with error: null, so a refused or stale delete looked like a success and the hook navigated to
// the dashboard as though the group were gone, while the row was still there.
//
// These tests render the real settings modal inside the real toast provider and assert what the user
// would see: no navigation, and the honest message on screen. A test that only read a boolean off the
// hook would pass while the screen still lied.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  from: vi.fn(),
  deleteResult: { data: [{ id: "99999999-8888-7777-6666-555555555555" }], error: null } as {
    data: unknown;
    error: unknown;
  },
}));

vi.mock("next/navigation", () => {
  const router = { replace: h.replace, push: h.push, refresh: () => {} };
  return { useRouter: () => router };
});

// #279: the settings hook now navigates through next-intl's router, which is what prefixes the locale.
// Mocked here for the same reason the other suites do it: next-intl's navigation client imports
// `next/navigation` in a way vitest cannot resolve from inside the package, so the mock stands in for
// the router the hook actually uses. The spies are the same two, so every assertion in this file keeps
// meaning what it meant: navigation happened, or it did not.
vi.mock("@/i18n/navigation", () => {
  const router = { replace: h.replace, push: h.push, refresh: () => {} };
  return { useRouter: () => router, Link: "a" };
});

// The catalogs are not loaded here: every t() returns its key, so the assertions name the exact key the
// screen asked for. The words themselves are checked against both catalogs at the bottom of the file.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const client = { from: h.from, rpc: async () => ({ data: null, error: null }) };
  return { createClient: () => client };
});

import { ToastProvider } from "@/providers/toast-provider";
import { useGroupSettings } from "@/hooks/group/use-group-settings";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: ME } as never;

// #537: the confirm field's placeholder carries bidi isolates around the group name, so that a Latin
// name keeps its own direction inside the RTL UI. An exact match on the bare name no longer finds the
// field; the isolates are the only difference.
const PLACEHOLDER = "\u2068Trip\u2069";

type Call = { method: string; args: unknown[] };

function makeChain(table: string) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of ["select", "eq", "or", "in", "delete", "update", "insert", "upsert", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    const methods = calls.map((c) => c.method);
    // PostgREST returns no body unless the write asks for the affected rows, so a delete without
    // .select() reports nothing at all. The mock keeps that shape, which is what makes removing the
    // .select() fail a test rather than pass one.
    const result =
      table === "groups" && methods.includes("delete")
        ? methods.includes("select")
          ? h.deleteResult
          : { data: null, error: null }
        : { data: null, error: null };
    return Promise.resolve(result).then(resolve);
  };

  return chain;
}

function GroupSurface() {
  const settings = useGroupSettings(GROUP_ID, GROUP, ME, []);

  return (
    <SettingsModal archiving={false} onArchiveGroup={() => {}}
      isOpen
      onClose={() => {}}
      group={GROUP}
      members={[]}
      isOwner
      canLeave={false}
      myNetBalance={0}
      deleteConfirmText={settings.deleteConfirmText}
      onDeleteConfirmTextChange={settings.setDeleteConfirmText}
      deletingGroup={settings.deletingGroup}
      deleteError={settings.deleteError}
      leavingGroup={settings.leavingGroup}
      transferring={false}
      onTransferOwnership={async () => null}
      onDeleteGroup={settings.handleDeleteGroup}
      onLeaveGroup={settings.handleLeaveGroup}
    />
  );
}

async function deleteThroughTheModal() {
  render(
    <ToastProvider>
      <GroupSurface />
    </ToastProvider>
  );

  fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: "Trip" } });
  fireEvent.click(screen.getByText("deletePermanently"));
}

beforeEach(() => {
  h.replace.mockReset();
  h.push.mockReset();
  h.from.mockReset();
  h.deleteResult = { data: [{ id: GROUP_ID }], error: null };
  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

describe("#240 group delete, as the user sees it", () => {
  it("stays on the page and shows the honest message when the delete matched no row", async () => {
    h.deleteResult = { data: [], error: null };

    await deleteThroughTheModal();

    await waitFor(() => expect(screen.getByText("groupSettings.deleteRefused")).toBeTruthy());
    // The screen must not behave as though the group were gone.
    expect(h.replace).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeTruthy();
  });

  it("leaves the page only when a row was actually deleted", async () => {
    await deleteThroughTheModal();

    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/dashboard"));
    expect(screen.queryByText("groupSettings.deleteRefused")).toBeNull();
  });

  it("shows the error message, and does not navigate, when the delete came back with an error", async () => {
    h.deleteResult = { data: null, error: { message: "permission denied for table groups" } };

    await deleteThroughTheModal();

    await waitFor(() => expect(screen.getByText("groupSettings.deleteFailed")).toBeTruthy());
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("says what is in the way when the group still holds money", async () => {
    // #250: the trigger refuses the delete and sends the counts in DETAIL.
    h.deleteResult = {
      data: null,
      error: { code: "P0252", details: "expenses=2 settlements=1", message: "This group still holds money" },
    };

    await deleteThroughTheModal();

    // #473: inline, beside the control, not a toast that disappears before it can be acted on.
    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toBe("groupSettings.deleteBlockedByMoney");
    // The generic failure would read as a bug; this is a refusal with a reason.
    expect(screen.queryByText("groupSettings.deleteFailed")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("still names the reason when the refusal carries no readable counts", async () => {
    h.deleteResult = { data: null, error: { code: "P0252", details: null, message: "refused" } };

    await deleteThroughTheModal();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("groupSettings.deleteBlockedByMoneyNoCounts")
    );
    expect(screen.queryByText("groupSettings.deleteFailed")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("keeps the plain failure message for an error that is not the guard", async () => {
    h.deleteResult = { data: null, error: { code: "42501", message: "permission denied" } };

    await deleteThroughTheModal();

    await waitFor(() => expect(screen.getByText("groupSettings.deleteFailed")).toBeTruthy());
    expect(screen.queryByText("groupSettings.deleteBlockedByMoney")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it.each(["en", "ar"])("does not claim the group still exists in the %s message", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    const value = messages.toasts.groupSettings.deleteRefused as string;
    // Zero rows means no row matched: the group may have been deleted elsewhere, so "it is still there"
    // is a claim the code cannot make either.
    expect(value).not.toMatch(/still there|still exists|لا تزال موجودة|لا يزال موجود/i);
    expect(value).toMatch(/refresh|حدّث/i);
  });

  it.each(["en", "ar"])("holds both true things in the %s copy: the delete removes the data, and the block", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    const copy = messages.groupSettings.deleteWarning as string;

    // #473: the foreign keys cascade, so a delete that goes through does remove the group's expenses,
    // settlements and member data - the original sentence was right about that. The trigger stops the
    // delete entirely while any of them exist. Both statements are true at once, so the copy carries
    // both, and this rejects the wrong correction as well as the silence it started from.
    const removed = locale === "en"
      ? [/permanently removes/i, /expenses/i, /settlements/i, /member data/i, /cannot be undone/i]
      : [/يزيل نهائياً/, /مصاريفها/, /تسوياتها/, /بيانات أعضائها/, /لا يمكن التراجع/];
    const blocked = locale === "en" ? [/cannot be deleted/i] : [/لا يمكن حذف/];
    for (const word of [...removed, ...blocked]) expect(copy, `${locale}: ${word}`).toMatch(word);

    const falseClaim = locale === "en"
      ? /(not deleted with it|never removes|does not delete expenses)/i
      : /(لا تُحذف المصاريف|لا يحذف المصاريف)/;
    expect(copy, `${locale}: false claim`).not.toMatch(falseClaim);
  });

  it.each(["en", "ar"])("names only advice an owner can actually take, in the %s copy", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    const copy = messages.groupSettings.deleteWarning as string;

    // Settling does not unblock: `respond_to_settlement` sets `status = 'completed'` (or 'rejected') and
    // the row stays, while `guard_group_delete` counts settlement rows regardless of status. Advising
    // someone to settle sends them to a dead end, so the copy may not say it.
    expect(copy, `${locale}: settle advice`).not.toMatch(locale === "en" ? /\bsettle\b/i : /سوِّ|سوّ/);
    // Transferring ownership and leaving is a database function with no caller in the app
    // (`transfer_group_ownership` has no call site), so it is not advice the copy can give either.
    expect(copy, `${locale}: transfer advice`).not.toMatch(
      locale === "en" ? /transfer|leave the group/i : /نقل الملكية|اترك المجموعة/
    );
    // `cancel_settlement` looks the row up by id, `from_user` and `status = 'pending'`, so the owner
    // cannot cancel a settlement someone else sent. The copy may not imply that they can.
    expect(copy, `${locale}: implies the owner cancels others`).not.toMatch(
      locale === "en" ? /cancel its pending settlements/i : /ألغِ تسوياتها/
    );

    // What an owner can actually do, and what genuinely cannot be removed.
    const realPaths = locale === "en"
      ? [/delete its expenses/i, /only be cancelled by the member who sent it/i, /still pending/i,
         /completed or rejected settlement cannot be removed/i]
      : [/يمكنك حذف مصاريفها/, /إلا من العضو الذي أرسلها/, /معلّقة/, /تسوية مكتملة أو مرفوضة/];
    for (const path of realPaths) expect(copy, `${locale}: ${path}`).toMatch(path);
  });

  it.each(["en", "ar"])("gives the same working advice in the %s refusal sentence", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    const keys = ["deleteBlockedByMoney", "deleteBlockedByMoneyNoCounts"];

    for (const key of keys) {
      const copy = messages.toasts.groupSettings[key] as string;
      // The runtime sentence is the one the user actually reads when the refusal lands, so it needs the
      // same check as the static paragraph: settling does not unblock, and the owner cannot cancel
      // someone else's settlement, so neither may be advised here.
      expect(copy, `${locale}:${key}: settle advice`).not.toMatch(locale === "en" ? /\bsettle\b/i : /سوِّ|سوّ/);
      const works = locale === "en"
        ? [/delete the expenses/i, /only be cancelled by the member who sent it/i, /still pending/i]
        : [/احذف المصاريف/, /إلا من العضو الذي أرسلها/, /معلّقة/];
      for (const path of works) expect(copy, `${locale}:${key}: ${path}`).toMatch(path);
    }
  });

  it("only names paths the app can actually take", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    // Every action the copy names has to exist as a call the app makes. Deleting an expense and
    // cancelling a pending settlement both do; `transfer_group_ownership` does not, which is why the
    // copy stopped naming it.
    const expenses = readFileSync(join(process.cwd(), "hooks/group/use-group-expenses.ts"), "utf8");
    const settlements = readFileSync(join(process.cwd(), "hooks/group/use-group-settlements.ts"), "utf8");
    expect(expenses).toContain('supabase.rpc("delete_expense"');
    expect(settlements).toContain('supabase.rpc("cancel_settlement"');
  });

  it("shows the refusal inline, next to the control, and not as a toast", async () => {
    h.deleteResult = {
      data: null,
      error: { code: "P0252", details: "expenses=1 settlements=0", message: "This group still holds money" },
    };

    await deleteThroughTheModal();

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toBe("groupSettings.deleteBlockedByMoney");
    // It sits inside the modal, under the delete control, so it survives the toast timeout.
    const button = screen.getByText("deletePermanently");
    expect(alert.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(["en", "ar"])("has both messages in the %s catalog", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    for (const key of [
      "deleteFailed",
      "deleteRefused",
      "deleteBlockedByMoney",
      "deleteBlockedByMoneyNoCounts",
    ]) {
      expect(typeof messages.toasts.groupSettings[key], `${locale}: ${key}`).toBe("string");
    }
  });
});
