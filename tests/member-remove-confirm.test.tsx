// @vitest-environment jsdom
// #438 — the same defect the friend card had, one screen over. Removing a member confirms with
// `member.display_name || member.username`, and a display name is free text with no uniqueness
// constraint: two members of one group can share it, and the owner's removal takes that person's
// access to the group and its records. The handle is the part that identifies the account, so it
// always appears in the confirm, alone when there is no display name to show beside it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ data: null, error: null })),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
  useLocale: () => "en",
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc: h.rpc, from: () => ({}) }),
}));

import { ToastProvider } from "@/providers/toast-provider";
import { useGroupMembers } from "@/hooks/group/use-group-members";
import type { Member } from "@/types/group";

const MEMBERS = [{ id: "m-1", username: "etuw", display_name: "33" }] as unknown as Member[];

function Surface({ name, username }: { name: string; username: string }) {
  const members = useGroupMembers("g-1", MEMBERS, () => {});
  return (
    <button onClick={() => members.handleRemoveMember("m-1", name, username)}>
      remove-member
    </button>
  );
}

function renderConfirm(name: string, username: string) {
  render(
    <ToastProvider>
      <Surface name={name} username={username} />
    </ToastProvider>
  );
  fireEvent.click(screen.getByText("remove-member"));
}

afterEach(cleanup);

describe("#438 the member removal confirm names the handle", () => {
  it("carries the display name and the handle together", async () => {
    renderConfirm("33", "etuw");

    await waitFor(() =>
      expect(screen.getByText("removeMemberTitle:33,etuw")).toBeTruthy()
    );
  });

  it("carries the handle alone when the member has no display name", async () => {
    // The fallback used to be the username in the same slot, which left the confirm identifying the
    // person by a field that is not unique when it is the display name - and by nothing else when it
    // is not.
    renderConfirm("", "etuw");

    await waitFor(() =>
      expect(screen.getByText("removeMemberTitleHandleOnly:etuw")).toBeTruthy()
    );
  });

  it("does not remove anyone unless the confirm is accepted", async () => {
    renderConfirm("33", "etuw");
    await waitFor(() => expect(screen.getByText("removeMemberTitle:33,etuw")).toBeTruthy());

    // The dialog is still open and nothing has been asked of the server.
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
