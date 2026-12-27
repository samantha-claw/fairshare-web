// @vitest-environment jsdom
// #34, app half, against the #268 contract: `get_group_details` no longer returns a token to anyone.
// The owner gets `invite: {active, expires_at}` and everyone else gets null, so the share modal has a
// resting state that is not a link. A link exists only after the owner mints one, and only then may a
// QR code, a copy button or a share button appear.
//
// These tests hold the modal to that: the failure this prevents is a share sheet that looks normal and
// hands out a URL with no token in it, which cannot join and does not error.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ locale: "en" }));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values?.date ? `${key}:${String(values.date)}` : key,
  useLocale: () => h.locale,
}));

import { QRShareModal } from "@/components/modals/qr/qr-share-modal";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";
const LINK = `https://app.example.com/join?id=${GROUP}&token=${TOKEN}`;

function open(props: Partial<React.ComponentProps<typeof QRShareModal>> = {}) {
  return render(
    <QRShareModal
      isOpen
      onClose={() => {}}
      value=""
      title="Trip"
      type="group"
      isOwner={false}
      onResetToken={vi.fn()}
      {...props}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.locale = "en";
});

afterEach(cleanup);

describe("#34 share modal resting state", () => {
  it("tells a member who is not the owner that the link is managed by the owner, and offers no link", () => {
    const { container } = open({ isOwner: false, invite: null });

    expect(screen.getByText("managedByOwner")).toBeTruthy();
    // No QR code, no copy, no share: there is nothing to hand out.
    expect(container.querySelector("svg rect")).toBeNull();
    expect(screen.queryByText("copyLink")).toBeNull();
    expect(screen.queryByText("share")).toBeNull();
    expect(screen.queryByText("createLink")).toBeNull();
  });

  it("offers the owner a create button when no link is active, and no link to copy", () => {
    const onResetToken = vi.fn().mockResolvedValue(undefined);
    const { container } = open({ isOwner: true, invite: { active: false, expires_at: null }, onResetToken });

    expect(screen.getByText("noActiveLink")).toBeTruthy();
    expect(container.querySelector("svg rect")).toBeNull();
    expect(screen.queryByText("copyLink")).toBeNull();

    // With nothing active there is nothing to invalidate, so creating goes straight through.
    fireEvent.click(screen.getByText("createLink"));
    return waitFor(() => expect(onResetToken).toHaveBeenCalledTimes(1));
  });

  it("tells the owner a link is active until it expires, without showing the link itself", () => {
    const { container } = open({
      isOwner: true,
      invite: { active: true, expires_at: "2026-12-21T20:45:00+00:00" },
    });

    expect(screen.getByText(/^activeLinkUntil:/)).toBeTruthy();
    // The contract never returns a token on load, so there is still nothing to encode or copy.
    expect(container.querySelector("svg rect")).toBeNull();
    expect(screen.queryByText("copyLink")).toBeNull();
  });

  it("shows the QR and the share actions once a link exists", () => {
    const { container } = open({ isOwner: true, value: LINK });

    expect(container.querySelector("svg rect")).not.toBeNull();
    expect(screen.getByText("copyLink")).toBeTruthy();
    expect(screen.getByText("share")).toBeTruthy();
    expect(screen.queryByText("managedByOwner")).toBeNull();
    expect(screen.queryByText("noActiveLink")).toBeNull();
  });

  it("never renders a QR code for an empty value", () => {
    // The regression this whole change exists for: an empty value used to be encoded as a QR code and
    // a copyable URL, so the sheet looked normal and the link could not join.
    const { container } = open({ isOwner: true, value: "" });
    expect(container.querySelector("svg rect")).toBeNull();
  });
  it("formats the expiry in the app's Arabic locale, so the digits match the rest of the app", () => {
    h.locale = "ar";
    open({ isOwner: true, invite: { active: true, expires_at: "2026-12-21T20:45:00+00:00" } });

    const line = screen.getByText(/^activeLinkUntil:/).textContent ?? "";
    // #181: the app shows Latin digits in both locales, so the expiry keeps its Arabic month name and
    // prints the year in Latin digits. This case used to assert the opposite, when ar-SA was what the
    // rest of the app showed.
    expect(line).toContain("2026");
    expect(line).not.toMatch(/[\u0660-\u0669]/);
    expect(line).toMatch(/[\u0600-\u06FF]/);
  });
});
