// @vitest-environment jsdom
// #238 — a refused storage delete used to erase the only record of an object that still needs
// removing, because the path lived in a local inside the save that failed. These pin the recovery:
// the path is kept, the next save and the next visit try again, a second failure stops instead of
// looping, an upload supersedes a pending delete, and a write that changes no row never reaches the
// delete at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const PUBLIC_URL = `https://xyz.supabase.co/storage/v1/object/public/avatars/${ME}/profile_image`;
const PENDING_KEY = `fairshare:pending-avatar-removal:${ME}`;

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn(),
  update: vi.fn(),
  row: { avatar_url: "" as string },
  // What the profile update settles with. `data: null` models a write that matched no row, which
  // Supabase reports without an error.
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

import {
  useProfileEdit,
  AVATAR_DELETE_FAILED,
  PROFILE_UPDATE_FAILED,
} from "@/hooks/use-profile-edit";

const save = { preventDefault: () => {} } as unknown as React.FormEvent;

async function mount() {
  const view = renderHook(() => useProfileEdit());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

/** Mount with a stored picture, remove it, and save — the save whose delete is refused. */
async function removeAndSave() {
  const view = await mount();
  view.result.current.handleAvatarRemove();
  await waitFor(() => expect(view.result.current.avatarRemoved).toBe(true));
  await view.result.current.handleSave(save);
  await waitFor(() => expect(view.result.current.saving).toBe(false));
  // The save promise can resolve a tick before React flushes the state it set, so callers that assert
  // on state after this must wait for it too. #269's Test job went red on the read below at 21:29
  // under load, which is exactly that gap (#271's class of flake).
  return view;
}

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.getPublicUrl.mockReset().mockReturnValue({ data: { publicUrl: PUBLIC_URL } });
  h.update.mockReset();
  h.row.avatar_url = PUBLIC_URL;
  h.updateResult = { data: { id: ME }, error: null };
  window.localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe("#238 a refused avatar delete is retried, not forgotten", () => {
  it("keeps the pending path when storage refuses, and clears it when a later save succeeds", async () => {
    h.remove.mockResolvedValueOnce({ error: { message: "row-level security" } });
    const view = await removeAndSave();

    // The refusal is on screen, the profile is clear, and the path is remembered rather than lost.
    await waitFor(() =>
      expect(view.result.current.errors.avatar_url).toBe(AVATAR_DELETE_FAILED)
    );
    await waitFor(() =>
      expect(view.result.current.pendingAvatarRemoval).toBe(`${ME}/profile_image`)
    );
    expect(window.localStorage.getItem(PENDING_KEY)).toBe(`${ME}/profile_image`);

    // The next save retries before it does anything else, and this time storage allows it.
    await view.result.current.handleSave(save);
    await waitFor(() => expect(view.result.current.saving).toBe(false));

    expect(h.remove).toHaveBeenCalledTimes(2);
    expect(h.remove.mock.calls[1][0]).toEqual([`${ME}/profile_image`]);
    await waitFor(() => expect(view.result.current.pendingAvatarRemoval).toBeNull());
    await waitFor(() => expect(view.result.current.errors.avatar_url).toBeUndefined());
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("stops after one failed retry instead of firing on every save", async () => {
    h.remove.mockResolvedValue({ error: { message: "row-level security" } });
    const view = await removeAndSave();
    expect(h.remove).toHaveBeenCalledTimes(1);

    // Second attempt: the retry, which also fails.
    await view.result.current.handleSave(save);
    await waitFor(() => expect(view.result.current.saving).toBe(false));
    expect(h.remove).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(view.result.current.errors.avatar_url).toBe(AVATAR_DELETE_FAILED)
    );

    // Third save: no further attempt, and the message is still there rather than replaced by a
    // success the user would not be able to square with the orphan.
    //
    // #428: count the calls this save makes, not the running total. A total read after `saving` flips
    // cannot tell a second removal apart from a count taken a tick early - this file's own helper
    // above documents that `saving` can flip before React flushes the rest of the state - and the
    // total also depended on the first two saves having made exactly one call each. The settled state
    // is the real assertion: the path is still pending and the failure message is still on screen.
    const callsBeforeThirdSave = h.remove.mock.calls.length;
    await view.result.current.handleSave(save);
    await waitFor(() => expect(view.result.current.saving).toBe(false));
    await waitFor(() =>
      expect(view.result.current.errors.avatar_url).toBe(AVATAR_DELETE_FAILED)
    );
    await waitFor(() =>
      expect(view.result.current.pendingAvatarRemoval).toBe(`${ME}/profile_image`)
    );
    // #585: the count is not the invariant. removeOwnAvatarObject has three callers - the mount
    // retry, this hook's retry, and the save's own removal of the object the profile just stopped
    // pointing at - so the total can move for a removal that is correct, and it did once in CI
    // (expected 3 to be 2) without anything about the retry changing. What must not happen is
    // another attempt at the path that has already failed twice, so that is what is asserted.
    const thirdSaveCalls = h.remove.mock.calls.slice(callsBeforeThirdSave);
    const pathsAttemptedOnThirdSave = thirdSaveCalls.flatMap((call) => call[0] as string[]);
    expect(pathsAttemptedOnThirdSave).not.toContain(`${ME}/profile_image`);
    expect(window.localStorage.getItem(PENDING_KEY)).toBe(`${ME}/profile_image`);
    expect(view.result.current.saveSuccess).toBe(false);
  });

  it("retries on the next visit, because the path outlives the page", async () => {
    h.remove.mockResolvedValueOnce({ error: { message: "row-level security" } });
    const first = await removeAndSave();
    expect(window.localStorage.getItem(PENDING_KEY)).toBe(`${ME}/profile_image`);
    first.unmount();

    // A fresh mount is a fresh hook: only storage can carry the leftover across it.
    const second = await mount();
    await waitFor(() => expect(h.remove).toHaveBeenCalledTimes(2));

    await waitFor(() => expect(second.result.current.errors.avatar_url).toBeUndefined());
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("retries the pending delete even when this save uploads a new picture", async () => {
    h.remove.mockResolvedValueOnce({ error: { message: "row-level security" } });
    const view = await removeAndSave();
    expect(window.localStorage.getItem(PENDING_KEY)).toBe(`${ME}/profile_image`);

    const file = new File(["x"], "new.png", { type: "image/png" });
    view.result.current.handleAvatarSelect(file);
    await waitFor(() => expect(view.result.current.avatarFile).toBe(file));
    await view.result.current.handleSave(save);
    await waitFor(() => expect(view.result.current.saving).toBe(false));

    // Before #241 this save skipped the retry, because the upload overwrote the constant path and the
    // object the earlier delete owed was already gone. Keys are per upload now, so the owed object is
    // still there: skipping the retry would strand it for good.
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledTimes(2);
    expect(h.remove.mock.calls[1][0]).toEqual([`${ME}/profile_image`]);
    expect((h.upload.mock.calls[0][0] as string)).not.toBe(`${ME}/profile_image`);

    await waitFor(() => expect(view.result.current.pendingAvatarRemoval).toBeNull());
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("never deletes the object when the profile update changed no row", async () => {
    // Supabase reports no error for an update that matches nothing, so only the row coming back can
    // tell the difference. Without this the bytes go and the row still points at them.
    h.updateResult = { data: null, error: null };
    const view = await removeAndSave();

    expect(h.remove).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(view.result.current.errors.general).toBe(PROFILE_UPDATE_FAILED)
    );
    expect(view.result.current.saveSuccess).toBe(false);
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
  });
});
