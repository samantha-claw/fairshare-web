// @vitest-environment jsdom
// #206 — the avatar fallback used to be `https://ui-avatars.com/api/?name=<display name>`, so every
// person without a picture made a request to a third party carrying their name, plus the viewer's
// IP and referrer. These pin that the fallback is drawn locally, that a name never reaches an image
// URL, and that a stored picture which fails to load also falls back locally instead of to the
// third party.
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";

import { Avatar } from "@/components/ui/avatar";

describe("Avatar", () => {
  it("draws initials locally when there is no picture", () => {
    const { container } = render(<Avatar name="Sara Al-Ahmad" />);

    expect(container.innerHTML).not.toContain("ui-avatars");
    expect(container.innerHTML).not.toContain("http");
    expect(container.textContent).toBe("SA");
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps the name readable for screen readers without an image alt", () => {
    const { container } = render(<Avatar name="Sara Al-Ahmad" />);

    expect(container.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Sara Al-Ahmad"
    );
  });

  it("does not leak a whitespace-only name, and shows the placeholder instead", () => {
    const { container } = render(<Avatar name="   " />);

    expect(container.textContent).toBe("?");
    expect(container.innerHTML).not.toContain("ui-avatars");
  });

  it("falls back locally when a stored picture fails to load", () => {
    const { container } = render(
      <Avatar src="https://example.test/broken.png" name="Mustafa" />
    );

    const img = container.querySelector("img");
    expect(img).not.toBeNull();

    fireEvent.error(img!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("MU");
    expect(container.innerHTML).not.toContain("ui-avatars");
  });

  it("renders the picture when there is one", () => {
    const { container } = render(
      <Avatar src="https://example.test/ok.png" name="Mustafa" />
    );

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.test/ok.png"
    );
  });
});
