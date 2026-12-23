// @vitest-environment jsdom
// #438 — the friend card is where a user picks which connection to remove, and it was carrying
// identity data that was not real: a constant tagline where the handle belongs, two hardcoded zeros
// styled as follower counts, and a verification badge no field backs. The card also hid the only
// identifier the account has, `friend_username`, behind a display name.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

import { FriendCard } from "@/app/[locale]/dashboard/friends/_components/friend-card";
import type { Friend } from "@/types/friend";

const FRIEND = {
  friend_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  friend_username: "etuw",
  friend_display_name: "33",
  friend_avatar_url: "",
} as Friend;

afterEach(cleanup);

describe("#438 the friend card shows identity the data supports", () => {
  it("shows the handle that identifies the account", () => {
    render(<FriendCard friend={FRIEND} onRemove={() => {}} />);

    // The handle, not the display name, is what tells two connections with the same name apart.
    expect(screen.getByText("@etuw")).toBeTruthy();
    expect(screen.getByText("33")).toBeTruthy();
  });

  it("shows the handle even when there is no display name", () => {
    render(<FriendCard friend={{ ...FRIEND, friend_display_name: "" }} onRemove={() => {}} />);

    // The heading falls back to the username, and the handle is still there rather than being the
    // thing the fallback consumed.
    expect(screen.getAllByText("etuw").length).toBeGreaterThan(0);
    expect(screen.getByText("@etuw")).toBeTruthy();
  });

  it("renders no follower or following counts", () => {
    render(<FriendCard friend={FRIEND} onRemove={() => {}} />);

    // They were literal zeros: the schema has no follow system at all.
    expect(screen.queryByText("followers")).toBeNull();
    expect(screen.queryByText("following")).toBeNull();
  });

  it("renders no verification badge", () => {
    const { container } = render(<FriendCard friend={FRIEND} onRemove={() => {}} />);

    // `Friend` carries no verification field, so a check beside the name claimed something no data
    // supports. The only svg left is the action button's arrow icon.
    const svgs = container.querySelectorAll("svg");
    expect(svgs.length).toBeLessThanOrEqual(1);
  });

  it("draws the initial rather than a generated face when there is no avatar", () => {
    const { container } = render(<FriendCard friend={FRIEND} onRemove={() => {}} />);

    // A dicebear portrait is invented identity on the card that decides who gets removed.
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("hands the whole friend to the remove action, so the confirm can name it", () => {
    const seen: { friend?: Friend } = {};
    render(<FriendCard friend={FRIEND} onRemove={(friend) => { seen.friend = friend; }} />);

    screen.getByText("remove").click();

    expect(seen.friend?.friend_username).toBe("etuw");
  });
});
