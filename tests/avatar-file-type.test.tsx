// @vitest-environment jsdom
// #33 — the client accepted anything whose `file.type` began with "image/" and the picker offered
// `image/*`, while the bucket allows jpeg, png, webp, gif, heic and heif at 5 MB. So an SVG or a TIFF
// was offered by the picker, accepted by the client, and refused by storage — and the user was told
// the *save* failed, about a file that was never allowed.
//
// These drive the hook's real `handleAvatarSelect`, not the validator alone: the point is what the
// screen says and what reaches the upload, not what a helper returns.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { act } from "@testing-library/react";
import { AVATAR_ACCEPT, AVATAR_MAX_BYTES, validateAvatarFile } from "@/lib/avatar-file";

const ME = "11111111-2222-3333-4444-555555555555";
const BUCKET = "https://xyz.supabase.co/storage/v1/object/public/avatars";

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn(),
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile/edit" };
});
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile/edit", Link: "a" };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "neq", "maybeSingle", "single", "insert", "update"]) {
    chain[method] = () => chain;
  }
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
    resolve({
      data: {
        display_name: "Kli",
        username: "kli",
        full_name: "Kli Mixico",
        avatar_url: "",
        bio: "",
      },
      error: null,
    });

  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => chain,
    storage: {
      from: () => ({ upload: h.upload, remove: h.remove, getPublicUrl: h.getPublicUrl }),
    },
  };
  return { createClient: () => client };
});

import { useProfileEdit } from "@/hooks/use-profile-edit";

async function mount() {
  const view = renderHook(() => useProfileEdit());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

function fileOf(type: string, bytes = 4) {
  return new File([new Uint8Array(bytes)], "picture", { type });
}

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.getPublicUrl.mockReset().mockImplementation((path: string) => ({
    data: { publicUrl: `${BUCKET}/${path}` },
  }));
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe("#33 the client allows what the bucket allows, and nothing else", () => {
  it("offers only the formats the bucket accepts", () => {
    // The picker and the validator read the same list, so the picker cannot invite a file the
    // validator then refuses.
    expect(AVATAR_ACCEPT.split(",").sort()).toEqual(
      ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"].sort()
    );
    expect(AVATAR_ACCEPT).not.toContain("image/*");
  });

  it("is what the file input actually offers", () => {
    // Wiring, not behaviour: the picker is the thing that invited the wrong files, so the list has
    // to reach it. A constant nothing reads would leave the defect exactly where it was.
    const page = readFileSync(
      join(process.cwd(), "app", "[locale]", "dashboard", "profile", "edit", "page.tsx"),
      "utf8"
    );
    expect(page).toMatch(/accept=\{AVATAR_ACCEPT\}/);
    expect(page).not.toMatch(/accept="image\/\*"/);
  });

  it.each(["image/svg+xml", "image/tiff", "image/bmp", "image/avif", "", "text/plain"])(
    "refuses %j before the upload starts",
    async (type) => {
      const view = await mount();
      act(() => {
        view.result.current.handleAvatarSelect(fileOf(type));
      });

      // A message about the file, not about the save, and nothing sent to storage.
      expect(view.result.current.errors.avatar_url).toBe("Please select a valid image file.");
      expect(view.result.current.avatarFile).toBeNull();
      expect(h.upload).not.toHaveBeenCalled();
    }
  );

  it.each(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"])(
    "accepts %s",
    async (type) => {
      const view = await mount();
      act(() => {
        view.result.current.handleAvatarSelect(fileOf(type));
      });
      expect(view.result.current.errors.avatar_url).toBeUndefined();
      expect(view.result.current.avatarFile).not.toBeNull();
    }
  );

  it("still refuses a file over the bucket's limit, and says so about the size", async () => {
    const view = await mount();
    act(() => {
      view.result.current.handleAvatarSelect(fileOf("image/png", AVATAR_MAX_BYTES + 1));
    });
    expect(view.result.current.errors.avatar_url).toBe("Image must be under 5MB.");
    expect(view.result.current.avatarFile).toBeNull();
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("accepts a file exactly at the limit, which the bucket does", () => {
    // `file_size_limit` refuses anything larger, so the boundary belongs on this side of the check.
    expect(validateAvatarFile({ type: "image/png", size: AVATAR_MAX_BYTES })).toBeNull();
    expect(validateAvatarFile({ type: "image/png", size: AVATAR_MAX_BYTES + 1 })).toBe("size");
  });
});
