// @vitest-environment jsdom
// #73 — the round action button covered the Arabic sidebar on desktop and the mobile tab bar's New
// button at 390x844. jsdom has no layout, so this pins the two decisions that caused it rather than
// measuring pixels: the button sits on the logical end (the sidebar is the first flex child, so it is
// on the right in Arabic), and it sits above the tab bar's band.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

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

  it("sits above the mobile tab bar rather than inside its band", () => {
    const { container } = render(<FloatingActionMenu options={options} />);
    const root = container.firstElementChild as HTMLElement;

    // The nav is `fixed bottom-4` with an 84px pill, so its top edge is about 100px from the bottom.
    // `bottom-24` (96px) put the button inside that band; `bottom-28` (112px) clears it.
    expect(root.className).not.toContain("bottom-24");
    expect(root.className).toContain("bottom-28");
  });
});
