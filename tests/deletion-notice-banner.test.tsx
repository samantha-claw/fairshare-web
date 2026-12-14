// @vitest-environment jsdom
// #226 — a deletion whose avatar cleanup failed signs the user out, so the warning has to survive that
// transition and show once on the signed-out view. Once, not forever, and not to whoever signs in next:
// the marker is consumed when it is read, so a refresh or a different person on the same device does
// not see a warning about something that already happened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const KEY = "fairshare.deletion.avatar-left";

vi.mock("next-intl", async () => {
  const actual = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const load = (locale: string) =>
    JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));
  return {
    useLocale: () => "en",
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "en", messages: load("en"), namespace }),
  };
});

import { DeletionNoticeBanner } from "@/components/auth/deletion-notice-banner";
import en from "../messages/en.json";

beforeEach(() => sessionStorage.clear());
afterEach(() => cleanup());

describe("#226 the deletion warning on the signed-out view", () => {
  it("shows the warning after a deletion whose cleanup failed", async () => {
    sessionStorage.setItem(KEY, "1");

    render(<DeletionNoticeBanner />);

    await waitFor(() =>
      expect(screen.getByText(en.deleteAccount.errors.avatarNotRemoved)).toBeTruthy()
    );
  });

  it("shows nothing on an ordinary sign-out where no deletion happened", () => {
    render(<DeletionNoticeBanner />);

    expect(screen.queryByText(en.deleteAccount.errors.avatarNotRemoved)).toBeNull();
  });

  it("clears the marker when it shows, so a refresh or the next person does not see it", async () => {
    sessionStorage.setItem(KEY, "1");

    render(<DeletionNoticeBanner />);
    await waitFor(() =>
      expect(screen.getByText(en.deleteAccount.errors.avatarNotRemoved)).toBeTruthy()
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();

    // A reload is a fresh mount, and a different person on the same device is the same thing.
    cleanup();
    render(<DeletionNoticeBanner />);
    expect(screen.queryByText(en.deleteAccount.errors.avatarNotRemoved)).toBeNull();
  });
});
