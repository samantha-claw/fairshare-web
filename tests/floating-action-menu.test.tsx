// @vitest-environment jsdom
// #73 — the round action button covered the Arabic sidebar on desktop and the mobile tab bar's New
// button at 390x844. jsdom has no layout, so this pins the two decisions that caused it rather than
// measuring pixels: the button sits on the logical end (the sidebar is the first flex child, so it is
// on the right in Arabic), and it sits above the tab bar's band.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { FloatingActionMenu } from "@/components/ui/floating-action-menu";

const options = [{ label: "Add expense", onClick: () => {} }];

afterEach(cleanup);

describe("#73 the action button clears both navigations", () => {
  it("uses the logical end, so it moves away from the sidebar in Arabic", () => {
    const { container } = render(<FloatingActionMenu options={options} />);
    const root = container.firstElementChild as HTMLElement;

    // `right-8` put it over the sidebar in RTL, because the sidebar is the first flex child.
    expect(root.className).not.toContain("right-4");
    expect(root.className).not.toContain("md:right-8");
    expect(root.className).toContain("end-4");
    expect(root.className).toContain("md:end-8");
  });

  it("anchors the open menu to the logical end, so it does not hang off the left in Arabic (#346)", () => {
    // Seen on the live build at 390 wide in Arabic: the root is `end-4`, which is the left edge in RTL,
    // and the menu inside it was `right-0`, so both items started 40px outside the viewport. jsdom has
    // no layout, so the class is what is held and the live measurement is the evidence.
    const { container } = render(<FloatingActionMenu options={options} />);
    fireEvent.click(screen.getByRole("button", { name: "toggleMenu" }));
    const menu = container.querySelector(".absolute.bottom-16");
    expect(menu).toBeTruthy();
    expect(menu!.className).toContain("end-0");
    expect(menu!.className).not.toContain("right-0");
  });

  it("keeps an action label on one line in a right-anchored pill (#346)", () => {
    // jsdom has no layout, so this pins the decision rather than measuring it: at 390 wide the longer
    // action labels ("Add Expense", "Settle Up") wrapped onto two lines inside the pill, which was
    // seen on the live build and fixed with `whitespace-nowrap`. The wrap cannot be reproduced here,
    // so the class is what is held; the live check is the evidence for the wrap itself.
    const { container } = render(
      <FloatingActionMenu options={[{ label: "Add Expense", onClick: () => {} }]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "toggleMenu" }));
    const item = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add Expense"),
    );
    expect(item).toBeTruthy();
    expect(item!.className).toContain("whitespace-nowrap");
  });

  it("sits above the mobile tab bar rather than inside its band", () => {
    const { container } = render(<FloatingActionMenu options={options} />);
    const root = container.firstElementChild as HTMLElement;

    // The nav is `fixed bottom-4` with an 84px pill, so its top edge is about 100px from the bottom.
    // `bottom-24` (96px) put the button inside that band; `bottom-28` (112px) clears it.
    expect(root.className).not.toContain("bottom-24");
    expect(root.className).toContain("bottom-28");
  });
});
