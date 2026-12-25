// @vitest-environment jsdom
// #643: the four profile fields counted in UTF-16 code units while `profileEditSchema` and the
// `profiles_*_len` constraints count code points. This reads the counters and the caps out of the
// rendered page for strings outside the basic plane, and holds the counter and the schema to the same
// verdict on every fixture - a counter that shows room the schema refuses is the defect.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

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
      formData: {
        display_name: "😀".repeat(25),
        username: "mu_salah",
        full_name: "😀".repeat(50),
        bio: "😀".repeat(250),
        avatar_url: "",
      },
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

import ProfileEditPage from "@/app/[locale]/dashboard/profile/edit/page";
import {
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  countCharacters,
  pasteGuard,
  profileEditSchema,
} from "@/lib/validations";

afterEach(cleanup);

/** The counter beside a field: the span under its label that reads `n/m`. */
const counterFor = (container: HTMLElement, id: string) =>
  Array.from(container.querySelectorAll(`label[for="${id}"] span`))
    .map((span) => (span.textContent ?? "").trim())
    .find((text) => /^\d+\/\d+$/.test(text));

const fieldFor = (container: HTMLElement, id: string) => container.querySelector(`#${id}`);

describe("#643 the profile counters count characters, not UTF-16 units", () => {
  it("shows code points for astral values in all four fields", () => {
    const { container } = render(<ProfileEditPage />);
    expect(counterFor(container, "display_name")).toBe(`25/${PROFILE_DISPLAY_NAME_MAX_LENGTH}`);
    expect(counterFor(container, "full_name")).toBe(`50/${PROFILE_FULL_NAME_MAX_LENGTH}`);
    expect(counterFor(container, "bio")).toBe(`250/${PROFILE_BIO_MAX_LENGTH}`);
    // The username is ASCII by construction, so its count is the same either way.
    expect(counterFor(container, "username")).toBe(`8/${PROFILE_USERNAME_MAX_LENGTH}`);
  });

  it("puts a cap on the three astral fields that cannot refuse a legal value", () => {
    const { container } = render(<ProfileEditPage />);
    for (const [id, bound] of [
      ["display_name", PROFILE_DISPLAY_NAME_MAX_LENGTH],
      ["full_name", PROFILE_FULL_NAME_MAX_LENGTH],
      ["bio", PROFILE_BIO_MAX_LENGTH],
    ] as const) {
      const cap = Number(fieldFor(container, id)?.getAttribute("maxlength"));
      // A code point is at most two UTF-16 units, so anything at or below `bound * 2` can refuse a
      // legal value - which is what a cap of `bound` did, at half the stated length.
      expect(cap, `${id} cap`).toBeGreaterThan(bound * 2);
      expect(cap, `${id} cap`).toBe(pasteGuard(bound));
    }
  });

  it("keeps the username at its bound, because its charset admits no astral character", () => {
    const { container } = render(<ProfileEditPage />);
    expect(fieldFor(container, "username")?.getAttribute("maxlength")).toBe(
      String(PROFILE_USERNAME_MAX_LENGTH)
    );
  });
});

describe("#643 the counter and the schema agree about every fixture", () => {
  const fixtures: Array<[string, string]> = [
    ["display name 50 astral", "😀".repeat(50)],
    ["display name 51 astral", "😀".repeat(51)],
    ["display name 25 family", "👨‍👩‍👧‍👦".repeat(25)],
    ["full name 100 astral", "😀".repeat(100)],
    ["full name 101 astral", "😀".repeat(101)],
    ["bio 250 astral", "😀".repeat(250)],
    ["bio 251 astral", "😀".repeat(251)],
    ["bio 125 family", "👨‍👩‍👧‍👦".repeat(125)],
    ["bio 250 ascii", "x".repeat(250)],
  ];

  it.each(fixtures)("counts %s the way the schema judges it", (name, value) => {
    const shown = countCharacters(value);
    const bound = name.startsWith("display")
      ? PROFILE_DISPLAY_NAME_MAX_LENGTH
      : name.startsWith("full")
        ? PROFILE_FULL_NAME_MAX_LENGTH
        : PROFILE_BIO_MAX_LENGTH;
    const key = name.startsWith("display") ? "display_name" : name.startsWith("full") ? "full_name" : "bio";
    const accepted = profileEditSchema.safeParse({ display_name: "Mu", username: "mu_salah", [key]: value }).success;
    expect(shown <= bound, `${name}: counter says ${shown}/${bound}, schema says ${accepted}`).toBe(accepted);
  });

  it("refuses an over-long display name with the sentence that names the limit", () => {
    const refused = profileEditSchema.safeParse({
      display_name: "😀".repeat(51),
      username: "mu_salah",
    });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.issues[0].message).toBe(
        `Display name must be under ${PROFILE_DISPLAY_NAME_MAX_LENGTH} characters.`
      );
    }
  });
});
