// @vitest-environment jsdom
// #232 — the mirror of #230. On removal the object is what the profile currently points at, so
// deleting it before the profile stops pointing at it means a failed update leaves a broken picture
// plus an error, with the bytes already gone. These pin the order, not just the outcome.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const PUBLIC_URL = `https://xyz.supabase.co/storage/v1/object/public/avatars/${ME}/profile_image`;

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn(),
  update: vi.fn(),
  order: [] as string[],
  updateError: null as null | { message?: string },
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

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
      h.order.push("update");
      h.update(...args);
      return chain;
    };
    (chain as { then?: unknown }).then = (resolveFn: (value: unknown) => unknown) =>
      updated
        ? resolveFn({ data: h.updateError ? null : { id: ME }, error: h.updateError })
        : resolveFn({
            data: {
              display_name: "Kli",
              username: "kli",
              full_name: "Kli Mixico",
              avatar_url: PUBLIC_URL,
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
        remove: async (...args: unknown[]) => {
          h.order.push("remove");
          return h.remove(...args);
        },
        getPublicUrl: h.getPublicUrl,
      }),
    },
  };
  return { createClient: () => client };
});

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { useProfileEdit } from "@/hooks/use-profile-edit";

const save = { preventDefault: () => {} } as unknown as React.FormEvent;

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.getPublicUrl.mockReset().mockReturnValue({ data: { publicUrl: PUBLIC_URL } });
  h.update.mockReset();
  h.order.length = 0;
  h.updateError = null;
  window.localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

/**
 * #232's removal, driven to the point where the save has been attempted.
 *
 * The save runs inside `act` for the reason #273 gives: awaiting `handleSave` alone leaves its state
 * updates queued, and this helper used to end on `waitFor(saving === false)`, which `saving` already
 * satisfies before the save starts. The wait therefore returned without the render that carries the
 * result, and the read after it could land on the pre-save snapshot. Main went red on exactly that
 * gap: `errors.general` was `undefined` on the CI machine and always defined locally.
 */
async function removePicture() {
  const view = renderHook(() => useProfileEdit());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  view.result.current.handleAvatarRemove();
  await waitFor(() => expect(view.result.current.avatarRemoved).toBe(true));
  await act(async () => {
    await view.result.current.handleSave(save);
  });
  return view;
}

describe("#232 removal order", () => {
  it("updates the profile before it removes the stored object", async () => {
    const view = await removePicture();

    await waitFor(() => expect(h.order).toEqual(["update", "remove"]));
    expect(view.result.current.errors.general).toBeFalsy();
  });

  it("leaves the object alone when the profile update fails", async () => {
    h.updateError = { message: "update failed" };
    const view = await removePicture();

    // And the user is told the save failed rather than shown a success.
    await waitFor(() => expect(view.result.current.errors.general).toBeTruthy());
    // The bytes are the thing that cannot be undone, so a failed update must not touch them.
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.order).toEqual(["update"]);
    expect(view.result.current.saveSuccess).toBe(false);
  });

  it("still reports a refused removal after the profile has let go", async () => {
    h.remove.mockResolvedValue({ error: { message: "row-level security" } });
    const view = await removePicture();

    await waitFor(() => expect(view.result.current.errors.avatar_url).toBe("avatar-delete-failed"));
    expect(h.order).toEqual(["update", "remove"]);
    // The profile is clear either way: the picture is off the profile even when the file stays.
    expect(h.update.mock.calls[0][0].avatar_url).toBe("");
  });
});
