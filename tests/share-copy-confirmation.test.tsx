// @vitest-environment jsdom
// #562: both share modals set `copied` on the failure path as well as the success path, so the button
// said "Copied!" whenever a copy was attempted. `document.execCommand("copy")` returns a boolean and
// it was discarded, which was the only signal the fallback gave.
//
// A test that clicks Copy and expects "Copied!" passes on the defect as well as on the fix, so these
// cases are about the failure direction as much as the success one: the first must be red on the old
// code, and the second must be red on a fix that simply never sets `copied`.
//
// The failure line is asserted in both directions too: it appears when the copy failed and it does
// not when the copy worked, because a line that is always there would pass a test that only looks
// for it after a failure.
//
// The third case is the path the issue does not name: `navigator.clipboard` missing entirely, which
// is the state of an insecure origin rather than a hypothetical. The write is skipped there, so the
// fallback's boolean is the only thing that can decide the button.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

import { QRShareModal } from "@/components/modals/qr/qr-share-modal";
import { ShareProfileModal } from "@/app/[locale]/dashboard/profile/_components/share-profile-modal";

afterEach(cleanup);

const PROFILE_URL = "https://fairshare.app/u/sam";
const GROUP_URL = "https://fairshare.app/g/abc";

function clipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  });
}

function execCommandReturning(result: boolean) {
  const exec = vi.fn(() => result);
  Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
  return exec;
}

function renderProfile() {
  render(
    <ShareProfileModal isOpen onClose={() => {}} profileUrl={PROFILE_URL} displayName="Sam" username="sam" />
  );
}

/** The qr modal's copy button is icon-only, so it is found by the icon it shows before the click. */
function qrCopyButton(): HTMLElement {
  const icon = document.querySelector("button .lucide-copy");
  if (!icon) throw new Error("the copy button is not on screen");
  return icon.closest("button") as HTMLElement;
}

describe("#562 the copy button only confirms a copy that happened", () => {
  it("does not say Copied when the clipboard refuses and the fallback fails", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    const exec = execCommandReturning(false);
    renderProfile();

    fireEvent.click(screen.getByText("copyLink"));

    // The fallback is what has to decide here, so wait for it to have run before reading the button.
    await waitFor(() => expect(exec).toHaveBeenCalled());
    expect(screen.queryByText("copied")).toBeNull();
    expect(screen.getByText("copyLink")).toBeTruthy();
    // #562: and it says so, in a live region, rather than leaving the button silent about it.
    expect(screen.getByRole("status").textContent).toBe("copyFailed");
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
  });

  it("says Copied when the clipboard write resolves", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    execCommandReturning(false);
    renderProfile();

    fireEvent.click(screen.getByText("copyLink"));

    await waitFor(() => expect(screen.getByText("copied")).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(PROFILE_URL);
    // A copy that worked must not also report a failure.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  // #565: the qr modal's rejected-write path. The case above reaches the qr failure line only through
  // a *missing* Clipboard API, so restoring the #562 bug in the qr catch - confirming there instead of
  // falling through - left every case green. This is the one that notices.
  it("does not confirm when the qr modal's clipboard write is refused and the fallback fails", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    const exec = execCommandReturning(false);
    render(<QRShareModal isOpen onClose={() => {}} value={GROUP_URL} title="Group link" />);

    fireEvent.click(qrCopyButton());

    await waitFor(() => expect(exec).toHaveBeenCalled());
    expect(document.querySelector("button .lucide-check")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("copyFailed");
  });

  it("reads the fallback's answer when the Clipboard API is missing entirely", async () => {
    clipboard(undefined);
    const exec = execCommandReturning(true);
    render(<QRShareModal isOpen onClose={() => {}} value={GROUP_URL} title="Group link" />);

    fireEvent.click(qrCopyButton());

    await waitFor(() => expect(document.querySelector("button .lucide-check")).toBeTruthy());
    expect(exec).toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("does not confirm when the Clipboard API is missing and the fallback fails", async () => {
    clipboard(undefined);
    const exec = execCommandReturning(false);
    render(<QRShareModal isOpen onClose={() => {}} value={GROUP_URL} title="Group link" />);

    fireEvent.click(qrCopyButton());

    await waitFor(() => expect(exec).toHaveBeenCalled());
    expect(document.querySelector("button .lucide-check")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("copyFailed");
  });
});
