// @vitest-environment jsdom
// #354. The modal has two owner paths and they disagree in one state.
//
// When an invite is ACTIVE but the page has no token in hand, the resting card says "A link is
// active until <date>. Create a new one to share it now." and shows a "Create Invite Link" button.
// That button's handler asks for confirmation (`invite.active ? setShowResetConfirm(true) : mint`),
// but the confirmation panel is gated on `showResetButton`, which requires `hasLink`. With no link,
// `hasLink` is false, so the panel never renders and the click does nothing visible.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));

import { QRShareModal } from "@/components/modals/qr/qr-share-modal";

afterEach(cleanup);

const activeInvite = { expires_at: "2026-12-22T00:00:00Z", active: true } as never;

describe("an active invite with no token in hand", () => {
  it("shows the confirmation panel when the owner asks for a new link", () => {
    render(
      <QRShareModal
        isOpen
        onClose={() => {}}
        type="group"
        title="Group link"
        value=""
        isOwner
        invite={activeInvite}
        onResetToken={async () => {}}
      />
    );

    // the resting card, which is what a group page with no token renders
    expect(screen.getByText("activeLinkUntil")).toBeTruthy();
    fireEvent.click(screen.getByText("createLink"));

    // the confirmation the click asked for
    expect(screen.getByText("resetConfirmTitle")).toBeTruthy();
    expect(screen.getByText("resetConfirm")).toBeTruthy();
    expect(screen.getByText("resetCancel")).toBeTruthy();
  });
});
