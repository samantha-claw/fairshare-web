// @vitest-environment jsdom
// #279 - the last two redirects of the class #47/#276/#278 fixed. `useGroupSettings` sent a user to
// "/dashboard" after deleting a group and after leaving one, through `next/navigation`'s router,
// which ignores the `[locale]` segment: an Arabic user who deleted a group landed on /en/dashboard,
// in English, mid-flow. The fix is the same one the auth and profile hooks took - next-intl's router,
// which prefixes the active locale.
//
// The behavioural case drives the real hook and asserts which router was called: the i18n one with
// "/dashboard", and next/navigation's not at all. The source case covers the other call site (the
// delete path needs a deeper supabase mock than the leave path, and both are one import apart).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  i18nReplace: vi.fn(),
  i18nPush: vi.fn(),
  plainReplace: vi.fn(),
  plainPush: vi.fn(),
  rpc: vi.fn(async () => ({ error: null })),
  from: vi.fn(),
  deletedRow: { data: [{ id: "group-1" }], error: null } as { data: unknown; error: unknown },
  toastError: vi.fn(),
  confirm: vi.fn(async () => true),
}));

// Two routers with different spies: whichever one the hook imported is the one that records the call.
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.i18nReplace, push: h.i18nPush }),
  Link: "a",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.plainReplace, push: h.plainPush }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc: h.rpc, from: h.from }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ error: h.toastError, success: vi.fn(), confirm: h.confirm }),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "ar",
}));

import { useGroupSettings } from "@/hooks/group/use-group-settings";

const GROUP = {
  id: "group-1",
  name: "Riyadh",
  owner_id: "owner-1",
  created_at: "2026-12-01T00:00:00Z",
  currency: "USD",
};

const ME = "member-1";

function LeaveButton() {
  // No balance row for ME, so the settle guard passes and the hook goes on to the redirect.
  const settings = useGroupSettings(GROUP.id, GROUP, ME, []);
  return (
    <button type="button" onClick={() => void settings.handleLeaveGroup()}>
      leave
    </button>
  );
}

function DeleteButtons() {
  // The delete path needs the confirmation text to equal the group name, which is state, so the two
  // clicks are separate on purpose: setting the text and calling the delete in one tick would read the
  // old value from the closure.
  const settings = useGroupSettings(GROUP.id, GROUP, ME, []);
  return (
    <>
      <button type="button" onClick={() => settings.setDeleteConfirmText(GROUP.name)}>
        type name
      </button>
      <button type="button" onClick={() => void settings.handleDeleteGroup()}>
        delete
      </button>
    </>
  );
}

beforeEach(() => {
  h.i18nReplace.mockClear();
  h.plainReplace.mockClear();
  h.rpc.mockClear();
  h.confirm.mockClear();
  h.from.mockReset();
  // The chain the hook awaits: from("groups").delete().eq().eq().select("id"). `select` resolves with
  // the affected row, which is how the hook tells a delete from a refusal (#240).
  h.from.mockImplementation(() => {
    const chain: Record<string, unknown> = {};
    for (const method of ["delete", "eq"]) chain[method] = () => chain;
    chain.select = () => Promise.resolve(h.deletedRow);
    return chain;
  });
});

afterEach(cleanup);

describe("#279 leaving a group redirects through the locale-aware router", () => {
  it("calls the i18n router with /dashboard, and never next/navigation's", async () => {
    render(<LeaveButton />);
    fireEvent.click(screen.getByText("leave"));

    await waitFor(() => expect(h.i18nReplace).toHaveBeenCalled());
    expect(h.i18nReplace).toHaveBeenCalledWith("/dashboard");
    expect(h.plainReplace).not.toHaveBeenCalled();
    // The leave RPC is the step before the redirect, so a redirect without it would be a different bug.
    expect(h.rpc).toHaveBeenCalledWith("leave_group", { _group_id: GROUP.id });
  });

  it("deleting a group redirects through the same router", async () => {
    render(<DeleteButtons />);
    fireEvent.click(screen.getByText("type name"));
    fireEvent.click(screen.getByText("delete"));

    await waitFor(() => expect(h.i18nReplace).toHaveBeenCalled());
    expect(h.i18nReplace).toHaveBeenCalledWith("/dashboard");
    expect(h.plainReplace).not.toHaveBeenCalled();
    // The delete itself has to have run: a redirect without it would be a different bug.
    expect(h.from).toHaveBeenCalledWith("groups");
  });

  it("imports the router from @/i18n/navigation, which is what fixes both call sites", () => {
    const source = readFileSync(resolve(process.cwd(), "hooks/group/use-group-settings.ts"), "utf8");
    expect(source).toContain('from "@/i18n/navigation"');
    expect(source).not.toContain('from "next/navigation"');
  });
});
