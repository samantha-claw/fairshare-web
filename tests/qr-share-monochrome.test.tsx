// @vitest-environment jsdom
// Stage 4 monochrome, the slice LEAD green-lit off the 21st.dev rulings. This modal is the one every
// member of a group opens, and it was the loudest surface in the app: a saturated indigo→blue (or
// purple→pink) gradient header with white text, a gradient share button, and light-mode red/emerald
// pairs for the reset and copied states.
//
// It is also the first surface moved onto the shared `components/ui/button.tsx` primitive, which
// existed with four variants and had zero importers before this.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));

import { QRShareModal } from "@/components/modals/qr/qr-share-modal";

const SATURATED = /\b(bg|text|border|from|to)-(blue|emerald|purple|orange|green|red|amber|indigo|teal|pink)-(50|100|200|600|700|900)\b/;

function renderModal() {
  return render(
    <QRShareModal
      isOpen
      onClose={() => {}}
      type="group"
      title="Group link"
      subtitle="Scan to join"
      value="https://fairshare.example/join/g1"
    />
  );
}

afterEach(cleanup);

describe("the QR share modal is monochrome", () => {
  it("uses no saturated colour class anywhere in the rendered markup", () => {
    const { container } = renderModal();
    const offenders: string[] = [];
    for (const el of Array.from(container.querySelectorAll("*"))) {
      const className = typeof el.className === "string" ? el.className : "";
      if (SATURATED.test(className)) offenders.push(className);
    }
    expect(offenders, `saturated classes still present:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("draws the header on a theme surface instead of a gradient", () => {
    const { container } = renderModal();
    const gradient = Array.from(container.querySelectorAll("*")).filter((el) =>
      typeof el.className === "string" && /bg-gradient-to/.test(el.className)
    );
    expect(gradient).toEqual([]);
  });

  it("draws its actions through the shared Button primitive", () => {
    // The primitive's own variant classes are the evidence: a hand-styled <button> that happens to
    // look similar will not carry them. Before this slice `components/ui/button.tsx` had zero
    // importers, so this is also the assertion that the adoption is real.
    const { container } = renderModal();
    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    // primary: the app's own monochrome primary, not a saturated fill.
    expect(buttons.some((c) => /bg-text-primary/.test(c) && /text-surface/.test(c))).toBe(true);
    // secondary: the bordered surface variant.
    expect(buttons.some((c) => /border-border/.test(c) && /bg-surface\b/.test(c))).toBe(true);
    // and the primitive's interaction treatment, which a one-off class string would not reproduce.
    expect(buttons.filter((c) => /active:scale-\[0\.98\]/.test(c)).length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the destructive reset confirm on the theme's negative token", () => {
    // The owner-only reset branch is behind a click, so a sweep that only renders the resting
    // state never sees it. That is exactly how a palette red survived inside the primitive while
    // this file's own classes were clean: the colour came from `Button`'s danger variant, not
    // from the modal. Rendering the branch is the difference between sweeping a file and
    // sweeping a surface.
    const { container } = render(
      <QRShareModal
        isOpen
        onClose={() => {}}
        type="group"
        title="Group link"
        value="https://fairshare.example/join/g1"
        isOwner
        onResetToken={async () => {}}
      />
    );
    fireEvent.click(screen.getByText("resetButton"));
    expect(screen.getByText("resetConfirmTitle")).toBeTruthy();

    const offenders: string[] = [];
    for (const el of Array.from(container.querySelectorAll("*"))) {
      const className = typeof el.className === "string" ? el.className : "";
      if (SATURATED.test(className)) offenders.push(className);
    }
    expect(offenders, `saturated classes in the reset confirm:\n${offenders.join("\n")}`).toEqual([]);

    const buttons = Array.from(container.querySelectorAll("button")).map((b) => b.className);
    expect(buttons.some((c) => /\bbg-negative\b/.test(c))).toBe(true);
    expect(buttons.some((c) => /\bbg-red-\d{2,3}\b/.test(c))).toBe(false);
  });

  it("still renders the link and the actions", () => {
    renderModal();
    expect(screen.getByText("https://fairshare.example/join/g1")).toBeTruthy();
    expect(screen.getByText("copyLink")).toBeTruthy();
    expect(screen.getByText("share")).toBeTruthy();
  });
});
