// @vitest-environment jsdom
// #66 and #76, both on the groups bento grid and both only visible in a render.
//
// #66: the first card was given `sm:col-span-2`, so with five groups the first one took the whole
// row and, because the cover keeps a 16:9 aspect ratio, grew to roughly 800px tall while the rest
// stayed half-width. The list read as one hero card plus a ragged grid.
//
// #76: the cover is a decorative image with the group name printed over it, but it carried the group
// name as its alt text and had no error path. When the source failed, the browser drew its
// broken-image icon and then the alt text as visible copy at the top of a tall blank area.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({}),
  usePathname: () => "/",
}));

import { GroupsBentoGrid } from "@/app/[locale]/dashboard/_components/groups-bento-grid";
import type { GroupBalance } from "@/types/dashboard";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function group(i: number): GroupBalance {
  return {
    group_id: `g${i}`,
    group_name: `Group ${i}`,
    currency: "USD",
    net_balance: 10 * i,
    owner_id: "u1",
    created_at: "2026-12-10T10:00:00Z",
    other_currency_balances: [],
  };
}

function renderGrid(groups: GroupBalance[]) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages("en")}>
      <GroupsBentoGrid groups={groups} userId="u1" />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#66 every group card is the same size", () => {
  it("does not give the first card a wider column span", () => {
    const { container } = renderGrid([group(1), group(2), group(3)]);

    const spanning = container.querySelectorAll('[class*="col-span"]');
    expect(spanning.length).toBe(0);
  });

  it("renders every group as its own card", () => {
    renderGrid([group(1), group(2), group(3)]);

    expect(screen.getAllByTestId("group-cover")).toHaveLength(3);
  });
});

describe("#76 a cover that does not load", () => {
  it("carries no alt text, because the group name is already printed on the card", () => {
    renderGrid([group(1)]);

    const img = screen.getByTestId("group-cover");
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("aria-hidden")).toBe("true");
  });

  it("is replaced by a placeholder instead of the browser's broken-image icon", () => {
    renderGrid([group(1)]);

    const img = screen.getByTestId("group-cover");
    fireEvent.error(img);

    expect(screen.queryByTestId("group-cover")).toBeNull();
    expect(screen.getByTestId("group-cover-placeholder")).toBeTruthy();
    // The group name is still on the card, and it is not the image's alt text any more.
    expect(screen.getByText("Group 1")).toBeTruthy();
  });
});
