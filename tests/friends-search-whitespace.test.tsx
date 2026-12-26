// @vitest-environment jsdom
// #575 on the friends page: the search trimmed to decide and matched the raw string, so ` sam `
// filtered and found nothing and the page said "no friends" about a list it had not filtered. The
// expense filters had the same shape; both now derive one trimmed value that the decision, the match
// and the empty state read.
//
// Asserted on what the page renders - the empty state's own sentence - so reverting the trim turns
// the first case red.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({
  Link: "a",
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));

const FRIEND = {
  id: "f1",
  friend_id: "u2",
  friend_username: "sam",
  friend_display_name: "Sam Rivera",
  friend_avatar_url: "",
  friendship_updated_at: "2026-12-12T12:00:00Z",
};

vi.mock("@/hooks/use-friends", () => ({
  useFriends: () => ({
    friends: [FRIEND],
    loading: false,
    loadingFriends: false,
    pendingRequests: [],
    outgoingRequests: [],
    loadingPending: false,
    acceptingId: null,
    decliningId: null,
    handleRemoveFriend: vi.fn(),
    handleAcceptRequest: vi.fn(),
    handleDeclineRequest: vi.fn(),
    handleCancelRequest: vi.fn(),
    handleSendRequest: vi.fn(),
    searchResults: [],
    searchQuery: "",
    setSearchQuery: vi.fn(),
    searchLoading: false,
  }),
}));

import FriendsPage from "@/app/[locale]/dashboard/friends/page";

afterEach(cleanup);

const renderPage = () => {
  const view = render(<FriendsPage />);
  const input = view.container.querySelector("input[type=text]") as HTMLInputElement;
  return { view, input };
};

/** The page's own "nothing matched" sentence, which is what a failed search shows. */
const showsNoResults = (view: ReturnType<typeof render>) =>
  view.container.textContent?.includes("friends.noFriendsFound") ?? false;

describe("#575 the friends search trims once", () => {
  it("finds the friend when the query has spaces around it", () => {
    const { view, input } = renderPage();

    fireEvent.change(input, { target: { value: " sam " } });

    expect(showsNoResults(view), "a search for ' sam ' claimed nothing matched").toBe(false);
    expect(view.container.textContent).toContain("Sam Rivera");
  });

  it("still says nothing matched for a query that genuinely matches nothing", () => {
    const { view, input } = renderPage();

    fireEvent.change(input, { target: { value: "zzz" } });

    expect(showsNoResults(view)).toBe(true);
  });

  it("does not claim a filtered list when the box holds only spaces", () => {
    const { view, input } = renderPage();

    fireEvent.change(input, { target: { value: "   " } });

    expect(showsNoResults(view), "spaces are not a query").toBe(false);
    expect(view.container.textContent).toContain("Sam Rivera");
  });
});
