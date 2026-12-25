// @vitest-environment jsdom
// #71: the empty states ended with "— Agent Split was here —", which is a build-time watermark rather
// than copy meant for a user. It rendered under every empty state in the app - Notifications with no
// items, Friends with no friends - and nothing failed, because a placeholder that is present is not a
// broken page. This is the case that makes its absence a fact rather than an intention.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  // The animation itself is not what this case is about; rendering the children is.
  const passthrough = ({ children, ...rest }: { children?: React.ReactNode }) => <div {...rest}>{children}</div>;
  return { ...actual, motion: new Proxy(actual.motion, { get: () => passthrough }) };
});

import { EmptyState } from "@/components/ui/empty-states/empty-state";

afterEach(cleanup);

describe("#71 no empty state carries the build-time watermark", () => {
  it("renders the copy it is given and nothing after it", () => {
    const { container } = render(
      <EmptyState title="No notifications" description="You are all caught up." />
    );
    const text = container.textContent ?? "";

    expect(text).toContain("No notifications");
    expect(text).toContain("You are all caught up.");
    // The exact placeholder, and the shape of it: a line that is only dashes and a label.
    expect(text).not.toContain("Agent Split");
    expect(text).not.toMatch(/—\s*\w[\w\s]*\s*was here\s*—/);
  });

  it("does not end with a stray em dash line when an action is given", () => {
    const { container } = render(
      <EmptyState
        title="No friends yet"
        description="Add someone to split with."
        action={{ label: "Add a friend", onClick: () => {} }}
      />
    );
    const text = (container.textContent ?? "").trim();

    expect(text.endsWith("Add a friend")).toBe(true);
    expect(text).not.toContain("was here");
  });
});
