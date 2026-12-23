// @vitest-environment jsdom
// #240. Every write in the app used to treat "no error" as "it happened", because PostgREST returns
// `error: null` for an UPDATE or DELETE that matched nothing. The code now asks for the affected rows
// at each site, and this file is the other half of that evidence: a mocked zero-row response, driven
// through the hook, asserting the user is not told something happened that did not.
//
// Each case fails against the pre-#240 shape, where the branch simply did not exist.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const AVATAR = `https://xyz.supabase.co/storage/v1/object/public/avatars/${ME}/profile_image`;

const h = vi.hoisted(() => ({
  remove: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: h.replace, refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard",
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push, replace: h.replace, refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard",
  Link: "a",
}));

// The hooks call `useToast().error(...)`, so the mock returns the toast object itself.
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({
    error: h.toastError,
    success: h.toastSuccess,
    info: vi.fn(),
    confirm: async () => true,
  }),
}));

// The whole point: every write answers "no error, no rows". A read answers empty, so the hooks mount
// on nothing and the only thing under test is what they do with a zero-row write.
vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  const result = { data: [], error: null, count: null };
  for (const m of ["select", "eq", "neq", "in", "or", "order", "limit", "insert", "update", "delete", "upsert"]) {
    chain[m] = () => chain;
  }
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.single = async () => ({ data: null, error: null });
  (chain as { then?: unknown }).then = (resolve: (v: unknown) => unknown) => resolve(result);

  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: ME } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => chain,
    rpc: async () => ({ data: null, error: null }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: h.remove,
        getPublicUrl: () => ({ data: { publicUrl: AVATAR } }),
      }),
    },
  };
  return { createClient: () => client };
});

import { useProfileEdit, PROFILE_UPDATE_FAILED } from "@/hooks/use-profile-edit";
import { useGroupSettings } from "@/hooks/group/use-group-settings";

const submit = { preventDefault: () => {} } as unknown as React.FormEvent;

beforeEach(() => {
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.toastError.mockReset();
  h.toastSuccess.mockReset();
  h.replace.mockReset();
  h.push.mockReset();
  window.localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe("#240 a write that matched no row is not reported as done", () => {
  it("profile save: says the save failed and does not delete the picture the profile still points at", async () => {
    const { result } = renderHook(() => useProfileEdit());
    await waitFor(() => expect(result.current.loading).toBe(false));

    // A valid form, so the save reaches the write rather than stopping at zod.
    act(() => {
      result.current.updateField("display_name", "Kli");
      result.current.updateField("username", "kli");
    });

    // Ask for the picture to be removed, so a save that landed would delete the stored object.
    result.current.handleAvatarRemove();
    await waitFor(() => expect(result.current.avatarRemoved).toBe(true));

    await act(async () => {
      await result.current.handleSave(submit);
    });

    // The update matched no row: the profile still points at the object, so it must survive.
    expect(h.remove).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(PROFILE_UPDATE_FAILED);
    expect(result.current.saveSuccess).toBe(false);
  });

  it("delete group: refuses on screen and does not navigate as though the group were gone", async () => {
    const group = { id: "g1", name: "Flat 4B", owner_id: ME, currency: "USD" } as never;
    const { result } = renderHook(() => useGroupSettings("g1", group, ME, []));

    act(() => result.current.setDeleteConfirmText("Flat 4B"));
    await act(async () => {
      await result.current.handleDeleteGroup();
    });

    expect(h.replace).not.toHaveBeenCalledWith("/dashboard");
    // #473: a delete outcome is reported inline beside the Danger Zone control rather than as a toast
    // that can expire before it is read. The hook exposes the sentence; the modal renders it.
    expect(result.current.deleteError).toBe("groupSettings.deleteRefused");
    expect(h.toastError).not.toHaveBeenCalled();
  });

});
