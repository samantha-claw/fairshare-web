// @vitest-environment jsdom
// #661: the profile page was rebuilt as one card in the app's own language. The identity card lost its
// gradient cover, blur blobs, glass action pills, white avatar ring, online dot, arbitrary radius and
// indigo shadow; the account details became label-over-value rows instead of four coloured icon chips;
// and the four money cards, the per-group balances and the embedded activity feed left the page,
// because those figures already live on the dashboard and on each group page.
//
// The follow-up narrowed it further: `profile-header.tsx` is gone and the card is the whole surface -
// avatar and name at the top of it, then the fields, then the settings row. These assert the structure
// and the classes that carry the decision. jsdom has no layout, so the pixels are the browser
// captures; what a unit test can hold is the shape.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next-intl", () => ({
  useLocale: () => "ar",
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${namespace}.${key}:${Object.values(values).join(",")}` : `${namespace}.${key}`,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={typeof href === "string" ? href : "#"} className={className}>
      {children}
    </a>
  ),
}));

import { ProfileInfoCard } from "@/app/[locale]/dashboard/profile/_components/profile-info-card";
import {
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  pasteGuard,
} from "@/lib/validations";

afterEach(cleanup);

const PROFILE = {
  id: "u1",
  username: "7play_519",
  full_name: "[AUDIT] Khaled",
  display_name: "khaled",
  avatar_url: "",
  bio: "A bio that is long enough to need a measure, so the prose width is visible in the capture.",
  created_at: "2026-02-20T00:00:00Z",
  is_public: true,
};

const CARD_SOURCE = readFileSync(
  join(process.cwd(), "app/[locale]/dashboard/profile/_components/profile-info-card.tsx"),
  "utf-8"
);

describe("#661 the profile is one card", () => {
  it("renders a single max-w-md surface with the app's card classes", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const cards = container.querySelectorAll("section");
    expect(cards.length, "one card, not a stack of them").toBe(1);
    const card = cards[0];
    expect(card.className).toContain("max-w-md");
    expect(card.className).toContain("border-border");
    expect(card.className).toContain("bg-surface");
    expect(card.className).toContain("shadow-sm");
  });

  it("keeps the decoration it replaced off the surface", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const html = container.innerHTML;
    for (const gone of [
      "bg-gradient-to-br",
      "blur-3xl",
      "backdrop-blur",
      "border-[6px]",
      "rounded-[2rem]",
      "shadow-indigo-500",
      "bg-emerald-500",
      "bg-indigo-50",
      "bg-cyan-50",
    ]) {
      expect(html, `${gone} should be gone from the card`).not.toContain(gone);
    }
  });

  it("puts the avatar and the name at the top of that same card", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const disc = container.querySelector(".rounded-full");
    expect(disc?.className).toContain("bg-surface-2");
    expect(disc?.className).toContain("text-text-primary");
    expect(disc?.textContent).toBe("KH");
    const heading = container.querySelector("h1");
    expect(heading?.textContent).toBe("khaled");
    // The header is the first thing in the card, before any field.
    expect(container.querySelector("section")?.firstElementChild?.contains(heading ?? null)).toBe(true);
  });

  it("keeps the #401 handle row and isolates the name and the bio", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const handleRow = Array.from(container.querySelectorAll("div")).find(
      (d) => d.getAttribute("dir") === "ltr"
    );
    expect(handleRow, "the handle row is still dir=ltr").not.toBeNull();
    expect(handleRow?.textContent).toContain("7play_519");
    const bdis = Array.from(container.querySelectorAll("bdi")).map((b) => b.textContent);
    expect(bdis).toContain("khaled");
    expect(bdis).toContain(PROFILE.bio);
  });
});

describe("#661 the account fields are rows, not coloured tiles", () => {
  it("renders four rows separated by hairlines", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const rows = container.querySelectorAll("dl > div");
    expect(rows.length).toBe(4);
    const divided = Array.from(rows).filter((r) => r.className.includes("border-t border-border"));
    expect(divided.length, "every row after the first carries the rule").toBe(3);
  });

  it("puts a text-xs label above a text-sm value in every row", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const labels = Array.from(container.querySelectorAll("dl dt"));
    const values = Array.from(container.querySelectorAll("dl dd"));
    expect(labels.length).toBe(4);
    expect(values.length).toBe(4);
    for (const label of labels) expect(label.className).toContain("text-xs");
    for (const value of values) expect(value.className).toContain("text-sm");
  });

  it("carries no icon chip and no accent", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile={false} />);
    // The only icons left are the affordances: the @ glyph and the settings chevron.
    for (const gone of ["bg-purple-50", "bg-amber-50", "rounded-2xl bg-"]) {
      expect(container.innerHTML, `${gone} should be gone`).not.toContain(gone);
    }
  });

  it("isolates every user-entered value", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const values = Array.from(container.querySelectorAll("dd"));
    expect(values.length).toBe(4);
    for (const value of values) {
      expect(value.querySelector("bdi"), `${value.textContent} should be isolated`).not.toBeNull();
    }
    // The handle keeps the LTR pin as well, because `@` and the username are not an Arabic run.
    const handle = values.find((v) => v.textContent?.includes("7play_519"));
    expect(handle?.querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
  });
});

describe("#661 only the owner, and only the two fields, can be edited here", () => {
  it("offers a pencil on full name and username for the owner", () => {
    render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const pencils = screen.getAllByRole("button", { name: /profile\.editField/ });
    expect(pencils.length).toBe(2);
    expect(pencils.map((p) => p.getAttribute("aria-label")).join(" ")).toContain("profile.fullName");
    expect(pencils.map((p) => p.getAttribute("aria-label")).join(" ")).toContain("profile.usernameLabel");
  });

  it("offers none on someone else's profile", () => {
    render(<ProfileInfoCard profile={PROFILE} isOwnProfile={false} />);
    expect(screen.queryAllByRole("button", { name: /profile\.editField/ }).length).toBe(0);
  });

  it("opens the row as an input with save and cancel, and closes again", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const pencil = screen.getAllByRole("button", { name: /profile\.editField/ })[0];
    fireEvent.click(pencil);

    const input = container.querySelector("dl input");
    expect(input, "the row became an input").not.toBeNull();
    expect((input as HTMLInputElement).value).toBe(PROFILE.full_name);
    expect(screen.getByRole("button", { name: "common.save" })).toBeTruthy();
    const cancel = screen.getByRole("button", { name: "common.cancel" });
    fireEvent.click(cancel);
    expect(container.querySelector("dl input"), "cancel puts the row back").toBeNull();
    expect(container.querySelectorAll("dl dd").length).toBe(4);
  });

  it("pins the username input to ltr", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const pencils = screen.getAllByRole("button", { name: /profile\.editField/ });
    fireEvent.click(pencils[1]);
    const input = container.querySelector("dl input") as HTMLInputElement;
    expect(input.getAttribute("dir")).toBe("ltr");
  });

  // #635/#639/#642: an HTML `maxlength` counts UTF-16 code units while the bound it stands for is
  // counted in code points - `char_length` in the database, zod here. A name of 100 astral characters
  // is 200 units, so a raw `PROFILE_FULL_NAME_MAX_LENGTH` cut a legal name in half at 50. Both name
  // fields take `pasteGuard` of their bound, the same helper the group name and description take.
  it("caps both name fields at pasteGuard of their bound, above the worst legal case", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const pencils = screen.getAllByRole("button", { name: /profile\.editField/ });

    fireEvent.click(pencils[0]);
    const fullName = container.querySelector("dl input") as HTMLInputElement;
    expect(fullName.getAttribute("maxlength")).toBe(String(pasteGuard(PROFILE_FULL_NAME_MAX_LENGTH)));
    // The worst legal case is the bound in code points, each of which may cost two units.
    expect(Number(fullName.getAttribute("maxlength"))).toBeGreaterThanOrEqual(
      2 * PROFILE_FULL_NAME_MAX_LENGTH
    );

    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    fireEvent.click(pencils[1]);
    const username = container.querySelector("dl input") as HTMLInputElement;
    expect(username.getAttribute("maxlength")).toBe(String(pasteGuard(PROFILE_USERNAME_MAX_LENGTH)));
    expect(Number(username.getAttribute("maxlength"))).toBeGreaterThanOrEqual(
      2 * PROFILE_USERNAME_MAX_LENGTH
    );
  });

  // The mutation this exists for: swapping `pasteGuard(PROFILE_FULL_NAME_MAX_LENGTH)` for a literal
  // `100` leaves the 50-character cut exactly where it was, and before this case no test noticed.
  it("takes the cap from the shared guard rather than a number of its own", () => {
    expect(CARD_SOURCE).toMatch(/maxLength=\{pasteGuard\(/);
    expect(CARD_SOURCE).not.toMatch(/maxLength=\{PROFILE_(FULL_NAME|USERNAME)_MAX_LENGTH\}/);
  });
});

describe("#661 the card links to where the rest of the account lives", () => {
  it("offers account settings to the owner", () => {
    render(<ProfileInfoCard profile={PROFILE} isOwnProfile />);
    const links = screen.getAllByRole("link");
    const settings = links.find((l) => l.getAttribute("href") === "/dashboard/settings");
    expect(settings).toBeTruthy();
  });

  it("renders no settings row on someone else's profile", () => {
    const { container } = render(<ProfileInfoCard profile={PROFILE} isOwnProfile={false} />);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).not.toContain("/dashboard/settings");
  });
});

describe("#661 the surface uses logical properties only", () => {
  it("has no physical inline utilities in the card or its link row", () => {
    const links = readFileSync(
      join(process.cwd(), "app/[locale]/dashboard/profile/_components/profile-links.tsx"),
      "utf-8"
    );
    for (const [name, source] of [
      ["profile-info-card.tsx", CARD_SOURCE],
      ["profile-links.tsx", links],
    ]) {
      const classNameLines = source
        .split("\n")
        .filter((line) => line.includes("className=") || line.includes("className={`"));
      for (const line of classNameLines) {
        for (const physical of ["ml-", "mr-", "pl-", "pr-", "left-", "right-", "text-left", "text-right"]) {
          expect(line, `${name} uses the physical utility ${physical}`).not.toContain(physical);
        }
      }
    }
  });
});

describe("#661 the header component is gone and the pages render one card", () => {
  const page = readFileSync(
    join(process.cwd(), "app/[locale]/dashboard/profile/page.tsx"),
    "utf-8"
  );
  const otherPage = readFileSync(
    join(process.cwd(), "app/[locale]/dashboard/profile/[id]/page.tsx"),
    "utf-8"
  );

  it("deletes profile-header.tsx", () => {
    expect(
      existsSync(join(process.cwd(), "app/[locale]/dashboard/profile/_components/profile-header.tsx"))
    ).toBe(false);
  });

  it("does not render the stat widgets, the embedded activity log or a second card", () => {
    for (const source of [page, otherPage]) {
      expect(source).not.toContain("StatsWidgets");
      expect(source).not.toContain("ActivityLog");
      expect(source).not.toContain("ProfileHeader");
      expect(source).not.toContain("ProfileLinks");
    }
  });

  it("renders the one card on both pages", () => {
    for (const source of [page, otherPage]) {
      expect(source).toContain("ProfileInfoCard");
    }
  });
});
