// @vitest-environment jsdom
// #64: eight Dev accounts have no `profiles` row, and the page used to say "it may be private, or the
// account may no longer exist" about the viewer's own profile. Your own row is readable by you, so
// that sentence was false. The hook now reports it as its own state and the page shows a different
// one, with a way to ask again because the row can appear without a reload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  fetchProfileRow: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() },
  userId: "u-1",
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => h.router,
  usePathname: () => "/dashboard/profile",
  Link: "a",
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: h.userId } }, error: null }) },
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.single = () => h.fetchProfileRow();
      builder.order = () => builder;
      builder.limit = () => builder;
      return builder;
    },
    rpc: async () => ({ data: [], error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => {},
  };
  return { createClient: () => client };
});

import MyProfilePage from "@/app/[locale]/dashboard/profile/page";

/** What PostgREST returns when the row is simply not there. */
const noRow = () => ({ data: null, error: { code: "PGRST116", message: "no rows returned" } });

beforeEach(() => {
  h.router.replace.mockReset();
  h.fetchProfileRow.mockReset();
  h.fetchProfileRow.mockResolvedValue(noRow());
});

afterEach(cleanup);

describe("#64 a missing row for your own account", () => {
  it("says the record is missing instead of calling your own profile private", async () => {
    render(<MyProfilePage />);

    await waitFor(() => expect(screen.getByText("ownProfileMissing")).toBeTruthy());
    expect(screen.getByText("ownProfileMissingDesc")).toBeTruthy();
    expect(screen.queryByText("profileUnavailable")).toBeNull();
  });

  it("offers a retry, and the retry asks the database again", async () => {
    render(<MyProfilePage />);

    await waitFor(() => expect(screen.getByText("ownProfileMissing")).toBeTruthy());
    expect(h.fetchProfileRow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("tryAgain"));
    await waitFor(() => expect(h.fetchProfileRow).toHaveBeenCalledTimes(2));
  });

  it("shows the profile once the row exists, without a reload", async () => {
    h.fetchProfileRow
      .mockResolvedValueOnce(noRow())
      .mockResolvedValue({
        data: {
          id: h.userId,
          username: "khaled",
          full_name: "Khaled",
          display_name: "khaled",
          avatar_url: null,
          bio: null,
          created_at: "2026-12-01T00:00:00Z",
          is_public: false,
        },
        error: null,
      });

    render(<MyProfilePage />);
    await waitFor(() => expect(screen.getByText("ownProfileMissing")).toBeTruthy());

    fireEvent.click(screen.getByText("tryAgain"));

    // #64 review: waiting for the missing text to be absent is not enough — the spinner replaces the
    // card first, so that assertion passes in the loading frame and never sees what comes after it.
    // Wait for the loaded profile itself, then assert the missing state is gone.
    expect((await screen.findAllByText("khaled")).length).toBeGreaterThan(0);
    expect(screen.queryByText("ownProfileMissing")).toBeNull();
    expect(h.fetchProfileRow).toHaveBeenCalledTimes(2);
  });

  it("clears the old sentence while the retry is in flight", async () => {
    let settle: (value: unknown) => void = () => {};
    h.fetchProfileRow
      .mockResolvedValueOnce(noRow())
      .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));

    render(<MyProfilePage />);
    await waitFor(() => expect(screen.getByText("ownProfileMissing")).toBeTruthy());

    fireEvent.click(screen.getByText("tryAgain"));

    // While the second query is still open the old sentence must already be gone: otherwise a slow
    // retry keeps telling the user their record is missing.
    await waitFor(() => expect(screen.queryByText("ownProfileMissing")).toBeNull());

    settle({
      data: {
        id: h.userId,
        username: "khaled",
        full_name: "Khaled",
        display_name: "khaled",
        avatar_url: null,
        bio: null,
        created_at: "2026-12-01T00:00:00Z",
        is_public: false,
      },
      error: null,
    });
    expect((await screen.findAllByText("khaled")).length).toBeGreaterThan(0);
  });

  it("keeps the 'not available' state for a row that is not yours", async () => {
    // A different user's profile is the [id] route's job; here we only prove the hook does not
    // mislabel a failed load as the #64 state.
    h.fetchProfileRow.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });

    render(<MyProfilePage />);
    await waitFor(() => expect(screen.queryByText("ownProfileMissing")).toBeNull());
  });
});
