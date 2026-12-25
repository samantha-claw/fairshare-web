// @vitest-environment jsdom
// #401 — the "@" in these two rows is an icon, not a character, so the flex row decided the order.
// In an Arabic page the first child is laid out at the right edge, and the profile header read
// `7play_519 @`; the friends search list had the same shape and the same result. Measured on a real
// 1280 viewport before the fix: icon 675-691 with the name at 589-671, and the name's own characters
// in order (589, 599, 609, ...), so this was never the string reordering - it was the row.
//
// These tests assert direction and order, not a string that happens to look right in one locale: the
// row holding the icon and the handle must resolve to ltr inside an rtl page, the icon must come
// first in the DOM, and the row must hold nothing but those two. Direction plus order is what puts
// the icon on the left in any browser; a text snapshot would pass in English and say nothing.
//
// The scan in tests/rtl-handle-bdi.test.ts is the net for new sites. This is the assertion.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Every t() returns its key, and the locale is Arabic, because that is the page these rows broke on.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "ar",
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

import { ProfileInfoCard } from "@/app/[locale]/dashboard/profile/_components/profile-info-card";
import { AddFriendSearch } from "@/app/[locale]/dashboard/friends/_components/add-friend-search";

const PROFILE = {
  id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  username: "7play_519",
  full_name: "kli mixico",
  display_name: "محمد أحمد",
  avatar_url: "",
  bio: "",
  created_at: "2026-12-01T00:00:00Z",
  is_public: true,
};

const SEARCH_RESULT = {
  id: "11111111-2222-3333-4444-555555555555",
  username: "7play_519",
  display_name: "محمد أحمد",
  avatar_url: "",
};

afterEach(cleanup);

/** The direction a browser resolves for this element: the nearest `dir`, on it or an ancestor. */
function resolvedDirection(el: Element): string {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const dir = node.getAttribute("dir");
    if (dir === "ltr" || dir === "rtl") return dir;
  }
  return "ltr";
}

/** The icon and the handle share one row, and the icon is the earlier of the two. */
function expectIconBeforeHandle(row: Element, handle: Element) {
  const icon = row.querySelector("svg");
  expect(icon).not.toBeNull();
  if (!icon) return;
  expect(icon.parentElement).toBe(handle.parentElement);
  expect(icon.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe("#401 the profile header's icon-based @ keeps the icon left of the handle", () => {
  function renderHeader() {
    return render(
      <div dir="rtl">
        <ProfileInfoCard
          profile={PROFILE}
          isOwnProfile={false}
          friendStatus="none"
          isProcessing={false}
          onAddFriend={() => {}}
          onCancelRequest={() => {}}
          onShareProfile={() => {}}
        />
      </div>
    );
  }

  it("resolves the handle row to ltr, inside a page that is still rtl", () => {
    renderHeader();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    // The page around the row is rtl - this is the Arabic page the header broke on.
    expect(resolvedDirection(row.parentElement ?? row)).toBe("rtl");
    expect(resolvedDirection(row)).toBe("ltr");
  });

  it("puts the icon before the handle in that row, which is what ltr then renders on the left", () => {
    renderHeader();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    expectIconBeforeHandle(row, handle);
  });

  it("keeps the row to the icon and the handle only, so the ltr attribute cannot swallow the name", () => {
    renderHeader();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    expect(row.children.length).toBe(2);
    // The Arabic display name above it is still laid out as Arabic.
    expect(resolvedDirection(screen.getByText("محمد أحمد"))).toBe("rtl");
  });
});

describe("#401 the friends search list's icon-based @ keeps the icon left of the handle", () => {
  function renderSearch() {
    return render(
      <div dir="rtl">
        <AddFriendSearch
          searchTerm="7pl"
          onSearchTermChange={() => {}}
          searchResults={[SEARCH_RESULT]}
          searching={false}
          sendingToId={null}
          cancellingId={null}
          onSendRequest={() => {}}
          onCancelRequest={() => {}}
          isOutgoingPending={() => false}
          getOutgoingRequestId={() => null}
          onClearSearch={() => {}}
        />
      </div>
    );
  }

  it("resolves the handle row to ltr, inside a page that is still rtl", () => {
    renderSearch();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    expect(resolvedDirection(row.parentElement ?? row)).toBe("rtl");
    expect(resolvedDirection(row)).toBe("ltr");
  });

  it("puts the icon before the handle in that row", () => {
    renderSearch();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    expectIconBeforeHandle(row, handle);
  });

  it("keeps the row to the icon and the handle only, and the display name beside it in rtl", () => {
    renderSearch();
    const handle = screen.getByText("7play_519");
    const row = handle.parentElement;
    expect(row).not.toBeNull();
    if (!row) return;
    expect(row.children.length).toBe(2);
    expect(resolvedDirection(screen.getByText("محمد أحمد"))).toBe("rtl");
  });
});
