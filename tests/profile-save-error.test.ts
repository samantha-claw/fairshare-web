// @vitest-environment node
// #400: a failed profile save printed the raw exception to the user. A rejected request surfaced
// "TypeError: Failed to fetch" in the form's error banner, because the catch block fell back to the
// exception's own message. The mapping now decides once, and everything without a sentence of ours
// becomes PROFILE_SAVE_FAILED, which the page translates.
import { describe, expect, it, vi } from "vitest";

// next-intl reaches next/navigation at import time; the hook only needs it to exist.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile/edit",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/profile/edit",
}));
import {
  PROFILE_SAVE_FAILED,
  PROFILE_UPDATE_FAILED,
  USERNAME_TAKEN,
  profileSaveErrorCode,
} from "@/hooks/use-profile-edit";

describe("#400 a failed save never becomes the exception's own words", () => {
  it("maps a transport failure to our own code", () => {
    expect(profileSaveErrorCode(new TypeError("Failed to fetch"))).toBe(PROFILE_SAVE_FAILED);
    expect(profileSaveErrorCode({ message: "TypeError: Failed to fetch (forced)" })).toBe(PROFILE_SAVE_FAILED);
    expect(profileSaveErrorCode(undefined)).toBe(PROFILE_SAVE_FAILED);
  });

  it("keeps the two failures that do have a sentence", () => {
    expect(profileSaveErrorCode({ message: PROFILE_UPDATE_FAILED })).toBe(PROFILE_UPDATE_FAILED);
    expect(profileSaveErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "profiles_username_key"' })).toBe(USERNAME_TAKEN);
    expect(profileSaveErrorCode({ message: "duplicate key value violates unique constraint" })).toBe(USERNAME_TAKEN);
  });
});
