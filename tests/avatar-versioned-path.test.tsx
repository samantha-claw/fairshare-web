// @vitest-environment jsdom
// #241 — the upload path used to be `<uid>/profile_image` for everyone, so a new photo replaced the
// bytes the profile already pointed at. A save whose profile update then failed told the user nothing
// had changed while their profile was already showing the new picture to everyone else. These pin the
// two halves of the fix: an upload nothing points at is removed when the save fails, and the object
// the profile just let go of is removed only once the profile has moved.
//
// #33 rides along: every delete is confined to the caller's own prefix, so a value from a writable
// column or from localStorage cannot point the app at someone else's object.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { act } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const BUCKET = "https://xyz.supabase.co/storage/v1/object/public/avatars";
const PENDING_KEY = `fairshare:pending-avatar-removal:${ME}`;

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn(),
  update: vi.fn(),
  row: { avatar_url: "" as string },
  updateResult: { data: { id: "x" } as { id: string } | null, error: null as null | { message?: string } },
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
        ? resolveFn(h.updateResult)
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

import { useProfileEdit, PROFILE_UPDATE_FAILED } from "@/hooks/use-profile-edit";

const save = { preventDefault: () => {} } as unknown as React.FormEvent;

async function mount() {
  const view = renderHook(() => useProfileEdit());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

function selectPicture(view: Awaited<ReturnType<typeof mount>>, name = "new.png") {
  const file = new File(["x"], name, { type: "image/png" });
  view.result.current.handleAvatarSelect(file);
  return file;
}

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  // Path-aware on purpose: a stub that always answers with the same URL would hide the fact that the
  // upload went somewhere new.
  h.getPublicUrl.mockReset().mockImplementation((path: string) => ({
    data: { publicUrl: `${BUCKET}/${path}` },
  }));
  h.update.mockReset();
  h.row.avatar_url = `${BUCKET}/${ME}/profile_image`;
  h.updateResult = { data: { id: ME }, error: null };
  window.localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe("#241 a failed save does not change the picture", () => {
  it("removes the object it just uploaded and leaves the stored picture alone", async () => {
    // The profile update matched no row: the save failed, and the profile still points at the old
    // object, which must keep its bytes.
    h.updateResult = { data: null, error: null };
    const view = await mount();
    const file = selectPicture(view);
    await waitFor(() => expect(view.result.current.avatarFile).toBe(file));

    await act(async () => {
      await view.result.current.handleSave(save);
    });

    const uploadedTo = h.upload.mock.calls[0][0] as string;
    // The upload went to a key of its own, so it never touched the bytes the profile points at.
    expect(uploadedTo.startsWith(`${ME}/`)).toBe(true);
    expect(uploadedTo).not.toBe(`${ME}/profile_image`);

    // Nothing references the new object, so it goes...
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith([uploadedTo]);
    // ...and the picture on the profile is untouched. Before #241 the upload had already overwritten
    // it, so the user was told "save failed" while everyone saw a new picture.
    expect(h.remove).not.toHaveBeenCalledWith([`${ME}/profile_image`]);

    await waitFor(() =>
      expect(view.result.current.errors.general).toBe(PROFILE_UPDATE_FAILED)
    );
    expect(view.result.current.saveSuccess).toBe(false);
  });

  it("reclaims the previous object after a successful replacement, and never the new one", async () => {
    // The half that stops storage leaking one object per upload. Without it, deleting the
    // `previousObjectPath` reassignment leaves every other case green while every replacement
    // abandons the old bytes forever.
    const view = await mount();
    const previousPath = `${ME}/profile_image`;
    expect(h.row.avatar_url).toBe(`${BUCKET}/${previousPath}`);

    const file = selectPicture(view);
    await waitFor(() => expect(view.result.current.avatarFile).toBe(file));
    await act(async () => {
      await view.result.current.handleSave(save);
    });

    const uploadedTo = h.upload.mock.calls[0][0] as string;
    expect(uploadedTo).not.toBe(previousPath);

    // The profile has moved, so the object it left behind goes...
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith([previousPath]);
    // ...and the picture the profile now points at does not.
    expect(h.remove).not.toHaveBeenCalledWith([uploadedTo]);
    expect(view.result.current.saveSuccess).toBe(true);
    expect(view.result.current.errors.avatar_url).toBeUndefined();
  });

  it("uses a different key for each upload", async () => {
    const view = await mount();

    const first = selectPicture(view, "one.png");
    await waitFor(() => expect(view.result.current.avatarFile).toBe(first));
    await act(async () => {
      await view.result.current.handleSave(save);
    });

    const second = selectPicture(view, "two.png");
    await waitFor(() => expect(view.result.current.avatarFile).toBe(second));
    await act(async () => {
      await view.result.current.handleSave(save);
    });

    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(h.upload.mock.calls[0][0]).not.toBe(h.upload.mock.calls[1][0]);
  });
});

describe("#33 a delete only ever reaches this user's own objects", () => {
  it("does not delete an object under another user's prefix, and does not call it a failure", async () => {
    h.row.avatar_url = `${BUCKET}/${OTHER}/profile_image`;
    const view = await mount();

    view.result.current.handleAvatarRemove();
    await waitFor(() => expect(view.result.current.avatarRemoved).toBe(true));
    await act(async () => {
      await view.result.current.handleSave(save);
    });

    expect(h.remove).not.toHaveBeenCalled();
    // Nothing of ours was there to delete, so the save is not reported as half-failed.
    expect(view.result.current.errors.avatar_url).toBeUndefined();
    expect(view.result.current.saveSuccess).toBe(true);
  });

  it("drops a tampered pending path instead of deleting through it", async () => {
    // The pending key lives in localStorage, which the user controls.
    window.localStorage.setItem(PENDING_KEY, `${OTHER}/profile_image`);
    const view = await mount();

    await waitFor(() => expect(view.result.current.pendingAvatarRemoval).toBeNull());
    expect(h.remove).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
    expect(view.result.current.errors.avatar_url).toBeUndefined();
  });
});
