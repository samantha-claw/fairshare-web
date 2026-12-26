// @vitest-environment jsdom
// #477: the archive control archived on a single click, and archiving cannot be undone - there is no
// un-archive RPC anywhere in the migration. So the control now asks for the group's name first, the
// way the delete control above it does, and the sentence it shows is the only place a person learns
// the action is permanent. These cases render the real modal against the real English catalogue, so
// the assertion is about the words that ship rather than about a key name.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), confirm: vi.fn() }),
}));

import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const GROUP = { id: "g1", name: "Trip", currency: "USD", owner_id: "me" };

function renderModal(onArchiveGroup = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SettingsModal
        archiving={false}
        onArchiveGroup={onArchiveGroup}
        isOpen
        onClose={() => {}}
        group={GROUP as never}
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
        onLeaveGroup={() => {}}
      />
    </NextIntlClientProvider>
  );
  return onArchiveGroup;
}

const confirmField = () => document.getElementById("group-archive-confirm") as HTMLInputElement | null;

afterEach(cleanup);

describe("#477 archiving asks first", () => {
  it("shows no confirmation until the archive control is used", () => {
    renderModal();
    expect(screen.queryByText(/no way to restore an archived group/i)).toBeNull();
    expect(confirmField()).toBeNull();
  });

  it("shows a sentence that says it cannot be undone, and names the group to type", () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: /archive group/i }));

    const warning = screen.getByText(/no way to restore an archived group/i).textContent ?? "";
    // The three things the sentence has to carry, from the catalogue that ships.
    expect(warning).toMatch(/deletes nothing/i);
    expect(warning).toMatch(/no way to restore an archived group/i);
    expect(warning).toMatch(/members no longer see it/i);
    // And the name to type is this group's, not a generic prompt.
    // The name is wrapped in U+2068/U+2069 isolates (#475), so the prompt is matched loosely
    // around them rather than by exact string.
    expect(document.body.textContent ?? "").toMatch(/Type ".*Trip.*" to confirm:/);
  });

  it("will not archive until the group's name is typed", () => {
    const onArchive = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /archive group/i }));

    const field = confirmField();
    expect(field).not.toBeNull();

    const confirmButton = screen.getAllByRole("button", { name: /archive group/i }).at(-1) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    fireEvent.click(confirmButton);
    expect(onArchive).not.toHaveBeenCalled();

    fireEvent.change(field!, { target: { value: "Trip" } });
    expect(confirmButton.disabled).toBe(false);
    fireEvent.click(confirmButton);
    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("lets the person back out without archiving", () => {
    const onArchive = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /archive group/i }));
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(screen.queryByText(/no way to restore an archived group/i)).toBeNull();
    expect(confirmField()).toBeNull();
    expect(onArchive).not.toHaveBeenCalled();
  });
});
