// @vitest-environment node
// #50: the form's SplitType carried "custom", which the selector cannot render (its switch has no
// case for it) and the database enum never stores. The name survives only as a legacy alias for an
// exact split, so one function decides what a stored value means and the UI type no longer offers a
// value it cannot draw.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { storedSplitType } from "@/lib/split-plan";

describe("#50 stored split types map to what the selector can render", () => {
  it("reads the legacy custom name as an exact split, the same rule as the planner", () => {
    expect(storedSplitType("custom")).toBe("exact");
  });

  it("passes the three real types through", () => {
    expect(storedSplitType("exact")).toBe("exact");
    expect(storedSplitType("percentage")).toBe("percentage");
    expect(storedSplitType("shares")).toBe("shares");
  });

  it("falls back to equal for equal, for nothing, and for anything unrecognised", () => {
    expect(storedSplitType("equal")).toBe("equal");
    expect(storedSplitType(null)).toBe("equal");
    expect(storedSplitType(undefined)).toBe("equal");
    expect(storedSplitType("weighted")).toBe("equal");
  });

  it("keeps custom out of the type the form and the selector use", () => {
    const hook = fs.readFileSync(
      path.join(process.cwd(), "hooks/group/use-group-expenses.ts"),
      "utf8"
    );
    const selector = fs.readFileSync(
      path.join(process.cwd(), "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx"),
      "utf8"
    );

    const unionOf = (source: string) => {
      const line = source.split("\n").find((l) => l.includes("export type SplitType"));
      return line ?? "";
    };

    // Both sides must describe the same set, and neither may offer "custom".
    expect(unionOf(hook)).not.toContain("custom");
    expect(unionOf(hook)).toContain('"exact"');
    expect(unionOf(selector)).not.toContain("custom");
  });
});
