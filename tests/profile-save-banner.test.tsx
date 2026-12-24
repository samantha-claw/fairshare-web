// @vitest-environment jsdom
// #400: the fix has two halves and this covers the half the mapping test could not - what actually
// reaches the screen. A rejected save used to put the exception's own words in the form's error
// banner, so a person read "TypeError: Failed to fetch".
//
// This renders the page with the hook's error state controlled and asserts the banner text: the
// translated sentence for a code we know, and never the raw string, whatever string it is.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const h = vi.hoisted(() => ({ errors: {} as Record<string, string> }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/en/dashboard/profile/edit",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile/edit",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/hooks/use-username-availability", () => ({
  useUsernameAvailability: () => ({ state: "idle", suggestions: [], check: vi.fn(), choose: vi.fn() }),
}));
vi.mock("@/hooks/use-auth", () => ({ generateCandidates: () => [] }));
vi.mock("@/hooks/use-profile-edit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-profile-edit")>();
  return {
    ...actual,
    useProfileEdit: () => ({
      formData: {
        display_name: "khaled",
        username: "7play_519",
        full_name: "khaled",
        bio: "",
        avatar_url: "",
      },
      errors: h.errors,
      saving: false,
      saveSuccess: false,
      updateField: vi.fn(),
      handleSave: vi.fn(),
      handleReset: vi.fn(),
      handleAvatarChange: vi.fn(),
      handleAvatarRemove: vi.fn(),
      avatarPreview: null,
      avatarPreviewUrl: null,
      avatarFile: null,
      avatarRemoved: false,
      loading: false,
      avatarUploading: false,
      originalData: {},
    }),
  };
});

import EditProfilePage from "@/app/[locale]/dashboard/profile/edit/page";
import {
  AVATAR_CANNOT_CONVERT,
  AVATAR_INVALID_TYPE,
  AVATAR_TOO_LARGE,
  PROFILE_LOAD_FAILED,
  PROFILE_SAVE_FAILED,
  PROFILE_UPDATE_FAILED,
} from "@/hooks/use-profile-edit";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));
const arabic = JSON.parse(readFileSync(resolve(process.cwd(), "messages/ar.json"), "utf8"));

function renderPage(errors: Record<string, string>, locale: "en" | "ar" = "en") {
  h.errors = errors;
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? arabic : messages}>
      <EditProfilePage />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#400 the save-error banner shows our sentence and never the exception", () => {
  it("renders the translated sentence for the save-failed code", () => {
    renderPage({ general: PROFILE_SAVE_FAILED });

    expect(screen.getByText(messages.profileEdit.profileSaveFailed)).toBeTruthy();
  });

  it("still renders the update-failed sentence for its own code", () => {
    renderPage({ general: PROFILE_UPDATE_FAILED });

    expect(screen.getByText(messages.profileEdit.profileUpdateFailed)).toBeTruthy();
  });

  it("tells a load failure that the load failed, not that a save was lost", () => {
    // The banner's fallback claims a save was not saved. A profile that failed to load must not get
    // that sentence - nothing was saved because nothing was attempted.
    renderPage({ general: PROFILE_LOAD_FAILED });

    expect(screen.getByText(messages.profileEdit.profileLoadFailed)).toBeTruthy();
    expect(screen.queryByText(messages.profileEdit.profileSaveFailed)).toBeNull();
  });

  it("never puts a raw exception message on the screen", () => {
    // What the hook would set if the fallback ever came back: the browser's own words.
    const raw = "TypeError: Failed to fetch";
    const { container } = renderPage({ general: raw });

    expect(container.textContent).not.toContain("TypeError");
    expect(container.textContent).not.toContain("Failed to fetch");
    // And the reader still gets a sentence they can act on.
    expect(screen.getByText(messages.profileEdit.profileSaveFailed)).toBeTruthy();
  });
});

// #345: a HEIC this browser cannot convert is not an invalid file - it is a valid photo our own
// picker offered. The code the hook sets gets its own sentence, in both languages, and the sentence
// tells the user what to do rather than only that it failed.
describe("#345 the unconvertible-photo message says what to do, in both languages", () => {
  it("renders the sentence for the cannot-convert code, not the invalid-file one", () => {
    renderPage({ avatar_url: AVATAR_CANNOT_CONVERT });

    expect(screen.getByText(messages.profileEdit.avatarCannotConvert)).toBeTruthy();
    expect(screen.queryByText("Please select a valid image file.")).toBeNull();
  });

  it("says it in Arabic too", () => {
    renderPage({ avatar_url: AVATAR_CANNOT_CONVERT }, "ar");

    expect(screen.getByText(arabic.profileEdit.avatarCannotConvert)).toBeTruthy();
  });

  it("tells the user what to do about it", () => {
    const sentence = messages.profileEdit.avatarCannotConvert as string;
    expect(sentence).toMatch(/JPEG|PNG/);
  });

  it("never shows the raw code", () => {
    const { container } = renderPage({ avatar_url: AVATAR_CANNOT_CONVERT });
    expect(container.textContent).not.toContain(AVATAR_CANNOT_CONVERT);
  });
});

// #415: the two remaining avatar messages were English literals set in the hook, so the Arabic page
// printed them as they stood. Both are codes now, and this is the test that should have caught it:
// an Arabic render must not contain the English sentence, and the English render must still read
// exactly as it did before the change.
describe("#415 the avatar file messages are translated, not printed in English", () => {
  const cases = [
    { code: AVATAR_INVALID_TYPE, key: "avatarInvalidType", english: "Please select a valid image file." },
    { code: AVATAR_TOO_LARGE, key: "avatarTooLarge", english: "Image must be under 5MB." },
  ] as const;

  for (const { code, key, english } of cases) {
    it(`says the ${key} sentence in English, unchanged`, () => {
      const { container } = renderPage({ avatar_url: code });

      expect(screen.getByText(messages.profileEdit[key])).toBeTruthy();
      // The sentence moved from the hook into the catalogue, so the rendered words are the same ones.
      expect(messages.profileEdit[key]).toBe(english);
      expect(container.textContent).not.toContain(code);
    });

    it(`says it in Arabic, and never the English sentence`, () => {
      const { container } = renderPage({ avatar_url: code }, "ar");

      expect(screen.getByText(arabic.profileEdit[key])).toBeTruthy();
      expect(container.textContent).not.toContain(english);
      expect(container.textContent).not.toContain(code);
    });
  }

  it("has real Arabic copy for both, not the English copied across", () => {
    for (const { key } of cases) {
      const sentence = arabic.profileEdit[key] as string;
      expect(sentence).toBeTruthy();
      expect(sentence).not.toBe(messages.profileEdit[key]);
      // Arabic script, so a fallback that silently kept the English fails here.
      expect(sentence).toMatch(/[\u0600-\u06FF]/);
    }
  });
});
