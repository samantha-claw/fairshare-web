// @vitest-environment jsdom
// #649: `profileEditSchema` trims `display_name` and `username` before it measures them against the
// bound, and does not trim `full_name` or `bio`. The counters counted the raw value in all four, so a
// display name of 50 characters followed by spaces printed 53/50 and then saved. This reads the
// rendered counters and holds each one to the schema's verdict on the same value.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const form: Record<string, string> = {
  display_name: "",
  username: "",
  full_name: "",
  bio: "",
  avatar_url: "",
};

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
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
      formData: { ...form },
      errors: {},
      saving: false,
      saveSuccess: false,
      loading: false,
      avatarFileProblem: null,
      avatarUploading: false,
      setField: vi.fn(),
      setAvatarFile: vi.fn(),
      removeAvatar: vi.fn(),
      handleSave: vi.fn(),
      dirty: false,
    }),
  };
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ProfileEditPage from "@/app/[locale]/dashboard/profile/edit/page";
import {
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  profileEditSchema,
} from "@/lib/validations";

afterEach(cleanup);
beforeEach(() => {
  form.display_name = "Mu Salah";
  form.username = "mu_salah";
  form.full_name = "";
  form.bio = "";
});

/** The counter beside a field: the span under its label that reads `n/m`. */
const counterFor = (container: HTMLElement, id: string) =>
  Array.from(container.querySelectorAll(`label[for="${id}"] span`))
    .map((span) => (span.textContent ?? "").trim())
    .find((text) => /^\d+\/\d+$/.test(text));

const accepted = (key: string, value: string) =>
  profileEditSchema.safeParse({
    display_name: key === "display_name" ? value : "Mu Salah",
    username: key === "username" ? value : "mu_salah",
    [key]: value,
  }).success;

describe("#649 the counters count the value the schema measures", () => {
  it("counts a display name with trailing spaces trimmed, and the schema saves it", () => {
    form.display_name = "x".repeat(PROFILE_DISPLAY_NAME_MAX_LENGTH) + "   ";
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "display_name")).toBe(
      `${PROFILE_DISPLAY_NAME_MAX_LENGTH}/${PROFILE_DISPLAY_NAME_MAX_LENGTH}`
    );
    expect(accepted("display_name", form.display_name), "the schema stores the trimmed 50").toBe(true);
  });

  it("still shows a display name that is over the bound once trimmed as over the bound", () => {
    form.display_name = "x".repeat(PROFILE_DISPLAY_NAME_MAX_LENGTH + 1);
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "display_name")).toBe(
      `${PROFILE_DISPLAY_NAME_MAX_LENGTH + 1}/${PROFILE_DISPLAY_NAME_MAX_LENGTH}`
    );
    expect(accepted("display_name", form.display_name)).toBe(false);
  });

  it("counts a username with trailing spaces trimmed, because the schema's preprocess trims it", () => {
    form.username = "mu_salah   ";
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "username")).toBe(`8/${PROFILE_USERNAME_MAX_LENGTH}`);
    expect(accepted("username", form.username)).toBe(true);
  });

  it("counts full_name raw, because the schema does not trim it", () => {
    form.full_name = "x".repeat(PROFILE_FULL_NAME_MAX_LENGTH) + "   ";
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "full_name")).toBe(
      `${PROFILE_FULL_NAME_MAX_LENGTH + 3}/${PROFILE_FULL_NAME_MAX_LENGTH}`
    );
    expect(accepted("full_name", form.full_name), "the schema refuses what the counter shows").toBe(false);
  });

  it("counts bio raw, because the schema does not trim it", () => {
    form.bio = "x".repeat(PROFILE_BIO_MAX_LENGTH) + " ";
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "bio")).toBe(`${PROFILE_BIO_MAX_LENGTH + 1}/${PROFILE_BIO_MAX_LENGTH}`);
    expect(accepted("bio", form.bio)).toBe(false);
  });

  it("holds every counter and the schema to the same verdict on the same value", () => {
    const fixtures: Array<[string, string, string]> = [
      ["display_name", "x".repeat(50) + "   ", "trimmed"],
      ["display_name", "x".repeat(51), "trimmed"],
      ["display_name", "  Mu  ", "trimmed"],
      ["username", "mu_salah   ", "trimmed"],
      ["username", "mu_salah_", "trimmed"],
      ["full_name", "x".repeat(100), "raw"],
      ["full_name", "x".repeat(100) + "   ", "raw"],
      ["bio", "x".repeat(250), "raw"],
      ["bio", "x".repeat(250) + " ", "raw"],
    ];
    for (const [key, value] of fixtures) {
      form.display_name = "Mu Salah";
      form.username = "mu_salah";
      form.full_name = "";
      form.bio = "";
      form[key] = value;
      const { container, unmount } = render(<ProfileEditPage />);
      const shown = counterFor(container, key) ?? "";
      const [count, bound] = shown.split("/").map(Number);
      const ok = accepted(key, value);
      expect(Number.isFinite(count) && count <= bound, `${key} ${JSON.stringify(value)}: counter ${shown}, schema ${ok}`).toBe(ok);
      unmount();
    }
  });
});

describe("#649 every counter states which value it counts", () => {
  const page = readFileSync(
    join(process.cwd(), "app/[locale]/dashboard/profile/edit/page.tsx"),
    "utf-8"
  );

  it("routes both counters through the unit instead of counting the raw value", () => {
    expect(page).toContain('countCharacters(countUnit === "trimmed" ? value.trim() : value)');
    expect(page).not.toContain("{countCharacters(value)}/{maxLength}");
  });

  it("declares the unit at all four call sites, the trimming fields first", () => {
    expect(page.match(/countUnit="trimmed"/g)?.length).toBe(2);
    expect(page.match(/countUnit="raw"/g)?.length).toBe(2);
  });
});
