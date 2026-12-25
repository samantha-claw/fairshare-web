// @vitest-environment jsdom
// #230 — the avatar upload used one constant path per user (`${uid}/profile_image`, upsert: true),
// so a replacement overwrites the object in place. Deleting "the old avatar" after that upload
// deletes the picture the user just chose. It is a silent no-op today only because there is no
// storage policy on the bucket; the day one is applied it becomes silent data loss. These pin the
// ordering (replacement performs no remove), that removal still removes, and that a refused remove
// reaches the screen instead of the console.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const PUBLIC_URL = `https://xyz.supabase.co/storage/v1/object/public/avatars/${ME}/profile_image`;

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn(),
  update: vi.fn(),
  row: { avatar_url: "" as string },
}));

vi.mock("next-intl", () => ({
  // #402: the profile hook reads the active locale to build the share link.
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile/edit" };
});

// #47: the hooks now redirect through next-intl's router, which prefixes the active locale.
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile/edit", Link: "a" };
});

vi.mock("@/lib/supabase/client", () => {
  const makeChain = () => {
    let updated = false;
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "maybeSingle", "single", "insert"]) {
      chain[method] = () => chain;
    }
    chain.update = (...args: unknown[]) => {
      updated = true;
      h.update(...args);
      return chain;
    };
    (chain as { then?: unknown }).then = (resolveFn: (value: unknown) => unknown) =>
      updated
        ? resolveFn({ data: { id: ME }, error: null })
        : resolveFn({
            data: {
              display_name: "Kli",
              username: "kli",
              full_name: "Kli Mixico",
              avatar_url: h.row.avatar_url,
              bio: "",
            },
            error: null,
          });
    return chain;
  };

  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => makeChain(),
    storage: {
      from: () => ({
        upload: h.upload,
        remove: h.remove,
        getPublicUrl: h.getPublicUrl,
      }),
    },
  };
  return { createClient: () => client };
});

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { useProfileEdit, AVATAR_DELETE_FAILED } from "@/hooks/use-profile-edit";

const save = { preventDefault: () => {} } as unknown as React.FormEvent;

async function mountWithAvatar() {
  const view = renderHook(() => useProfileEdit());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.getPublicUrl.mockReset().mockReturnValue({ data: { publicUrl: PUBLIC_URL } });
  h.update.mockReset();
  h.row.avatar_url = PUBLIC_URL;
  // jsdom has no object URLs; the hook only needs a stable string for the preview.
  window.localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe("#230 avatar object deletion", () => {
  it("removes the previous object when the picture is replaced, never the new one", async () => {
    const { result } = await mountWithAvatar();

    const file = new File(["x"], "new.png", { type: "image/png" });
    result.current.handleAvatarSelect(file);
    await waitFor(() => expect(result.current.avatarFile).toBe(file));

    // #273: the save has to be driven inside act. Awaiting it alone leaves the state updates queued,
    // and the assertion below then reads the snapshot from before the save: the wait on `saving` is
    // satisfied by the pre-save value, so it never waits for the render that carries the result.
    await act(async () => {
      await result.current.handleSave(save);
    });

    // #241: the upload goes to a key of its own, so the picture the profile already points at keeps
    // its bytes until the profile has moved off it.
    expect(h.upload).toHaveBeenCalledTimes(1);
    const uploadedTo = h.upload.mock.calls[0][0] as string;
    expect(uploadedTo.startsWith(`${ME}/`)).toBe(true);
    expect(uploadedTo).not.toBe(`${ME}/profile_image`);

    // The object the profile has just stopped pointing at is the one removed...
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith([`${ME}/profile_image`]);
    // ...and never the key that was just uploaded. That is #230's bug, and it is still a bug.
    expect(h.remove).not.toHaveBeenCalledWith([uploadedTo]);
    expect(result.current.errors.avatar_url).toBeUndefined();
  });

  it("still removes the stored object when the picture is removed, and says so when refused", async () => {
    h.remove.mockResolvedValue({ error: { message: "new row violates row-level security policy" } });
    const { result } = await mountWithAvatar();

    result.current.handleAvatarRemove();
    await waitFor(() => expect(result.current.avatarRemoved).toBe(true));

    await act(async () => {
      await result.current.handleSave(save);
    });

    expect(h.remove).toHaveBeenCalledWith([`${ME}/profile_image`]);
    // The refusal is on screen, not in the console, and it is a code the page translates.
    expect(result.current.errors.avatar_url).toBe(AVATAR_DELETE_FAILED);
    // ...and the success notice is not shown alongside it. Both live in this hook's state
    // (`errors.avatar_url` and `saveSuccess`), which is where the exclusivity is decided, so this
    // asserts the decision rather than two unrelated renders.
    expect(result.current.saveSuccess).toBe(false);
    // The profile is still cleared, so the picture is off the profile either way.
    expect(h.update.mock.calls[0][0].avatar_url).toBe("");
  });

  it("clears the picture with no error when the stored object goes", async () => {
    const { result } = await mountWithAvatar();

    result.current.handleAvatarRemove();
    await waitFor(() => expect(result.current.avatarRemoved).toBe(true));

    await act(async () => {
      await result.current.handleSave(save);
    });
    // The success notice is the state this case asserts, so wait on it rather than on `saving`, which
    // is already false before the save starts and so never waits for the render that carries it.
    await waitFor(() => expect(result.current.saveSuccess).toBe(true));

    expect(h.remove).toHaveBeenCalledWith([`${ME}/profile_image`]);
    // The success notice may show, and the storage-failure message may not: the other half of the
    // same exclusivity, asserted from the side that succeeded.
    expect(result.current.errors.avatar_url).toBeUndefined();
    expect(result.current.saveSuccess).toBe(true);
    expect(
      Boolean(result.current.saveSuccess && result.current.errors.avatar_url)
    ).toBe(false);
  });
});
