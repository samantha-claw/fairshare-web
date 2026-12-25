// @vitest-environment jsdom
// #550: the four profile fields declared a `maxLength` and the two components that render them dropped
// it, so no input carried a `maxlength` attribute: the cap lived in the counter and in the save-time
// schema, and the field let a user type past both. The signed-in pass read `-1` on all four.
//
// This asserts the attribute on the rendered element, not the counter, and it renders the real page -
// a test that mocked the components would pass on a component that accepts the prop and ignores it,
// which is the defect itself. Both directions are checked because the attribute has to survive the
// RTL render as well; it is direction-independent, and that is worth knowing rather than assuming.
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
      formData: { display_name: "khaled", username: "7play_519", full_name: "khaled", bio: "", avatar_url: "" },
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
  pasteGuard,
} from "@/lib/validations";
import { USERNAME_CHARSET } from "@/lib/username-availability";

/**
 * The four fields the page caps, and the attribute each one now carries.
 *
 * #643: the three that take astral text carry `pasteGuard(bound)` rather than the bound, because an
 * HTML maxlength is counted in UTF-16 code units and the bound is code points - at 50 the display name
 * refused 25 emoji. The username keeps the bound: `USERNAME_CHARSET` admits only `a-z0-9_`, so units and
 * code points are the same number there and a wider cap would only let someone type past a limit the
 * field can already express. The case below asserts that exemption rather than trusting it.
 */
const CAPPED = [
  ["display_name", String(pasteGuard(PROFILE_DISPLAY_NAME_MAX_LENGTH))],
  ["username", String(PROFILE_USERNAME_MAX_LENGTH)],
  ["full_name", String(pasteGuard(PROFILE_FULL_NAME_MAX_LENGTH))],
  ["bio", String(pasteGuard(PROFILE_BIO_MAX_LENGTH))],
] as const;

afterEach(cleanup);

describe("#550 every capped field carries the cap on the element", () => {
  for (const dir of ["ltr", "rtl"] as const) {
    it(`puts the maxlength attribute on all four fields, ${dir}`, () => {
      const { container } = render(
        <div dir={dir}>
          <ProfileEditPage />
        </div>
      );

      for (const [id, limit] of CAPPED) {
        const field = container.querySelector(`#${id}`);
        expect(field, `${id} is not rendered`).not.toBeNull();
        expect(field!.getAttribute("maxlength"), `${id} maxlength`).toBe(limit);
      }
    });
  }
});

describe("#643 the username field is exempt because its charset cannot hold an astral character", () => {
  it("rejects anything outside a-z0-9_, so units and code points are the same number", () => {
    // This is the reason the username keeps `maxLength={30}` while the other three fields take a guard:
    // the mismatch needs a character outside the basic plane to bite, and no username can contain one.
    expect(USERNAME_CHARSET.test("😀")).toBe(false);
    expect(USERNAME_CHARSET.test("mu_salah")).toBe(true);
    expect(USERNAME_CHARSET.test("👍🏽")).toBe(false);
    for (const value of ["😀", "👨‍👩‍👧‍👦", "🇪🇬"]) {
      expect(value.length, "the fixture has to be astral for this to prove anything").toBeGreaterThan([...value].length);
    }
  });
});
