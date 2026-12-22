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
    <SettingsModal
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
      leavingGroup={settings.leavingGroup}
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

  fireEvent.change(screen.getByPlaceholderText("Trip"), { target: { value: "Trip" } });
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
    expect(screen.getByPlaceholderText("Trip")).toBeTruthy();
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

    await waitFor(() => expect(screen.getByText("groupSettings.deleteBlockedByMoney")).toBeTruthy());
    // The generic failure would read as a bug; this is a refusal with a reason.
    expect(screen.queryByText("groupSettings.deleteFailed")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("still names the reason when the refusal carries no readable counts", async () => {
    h.deleteResult = { data: null, error: { code: "P0252", details: null, message: "refused" } };

    await deleteThroughTheModal();

    await waitFor(() =>
      expect(screen.getByText("groupSettings.deleteBlockedByMoneyNoCounts")).toBeTruthy()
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
