// @vitest-environment jsdom
// Stage 4 slice 0b. The primitive spread `ButtonHTMLAttributes` and never set `type`, so a
// `<Button>` inside a form inherited the HTML default and submitted it. That is invisible until the
// primitive lands in its first form, and the sweep is about to put it in three (group create,
// add-member, group settings). A stray submit there reloads the page mid-flow.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Button } from "@/components/ui/button";

afterEach(cleanup);

function Form({ type }: { type?: "button" | "submit" }) {
  const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
  return (
    <form onSubmit={onSubmit}>
      <Button type={type}>go</Button>
    </form>
  );
}

describe("the button primitive does not submit a form by default", () => {
  it("leaves the form alone when no type is given", () => {
    const { container } = render(<Form />);
    const form = container.querySelector("form")!;
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", onSubmit);

    fireEvent.click(screen.getByText("go"));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("go").closest("button")!.getAttribute("type")).toBe("button");
  });

  it("still submits when the caller asks for it", () => {
    const { container } = render(<Form type="submit" />);
    const form = container.querySelector("form")!;
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", onSubmit);

    fireEvent.click(screen.getByText("go"));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("go").closest("button")!.getAttribute("type")).toBe("submit");
  });
});
