import { describe, expect, it } from "vitest";

import { cn, getAvatarGradient, getInitials } from "@/lib/utils";

describe("cn", () => {
  it("joins class names and drops falsy ones", () => {
    expect(cn("p-4", false && "hidden", undefined, "text-sm")).toBe("p-4 text-sm");
  });
});

describe("getInitials", () => {
  it("uses the first two words", () => {
    expect(getInitials("Sara Al-Ahmad")).toBe("SA");
  });

  it("falls back to two letters for a single word", () => {
    expect(getInitials("Mustafa")).toBe("MU");
  });

  it("returns a placeholder for an empty name", () => {
    expect(getInitials("")).toBe("?");
  });

  it("returns a placeholder for a whitespace-only name", () => {
    // #206: these used to return two spaces, because the slice ran on the untrimmed string.
    expect(getInitials("   ")).toBe("?");
    expect(getInitials("  Mustafa  ")).toBe("MU");
  });

  it("takes the last word, not the second, in a long name", () => {
    expect(getInitials("Sara bint Ahmad")).toBe("SA");
  });

  it("keeps an Arabic name in Arabic", () => {
    expect(getInitials("محمد علي")).toBe("مع");
  });

  it("takes whole code points, so an emoji is never split into surrogates", () => {
    expect(getInitials("😀 😀")).toBe("😀😀");
    expect(getInitials("🙂 Sara")).toBe("🙂S");
    expect(getInitials("😀 😀")).not.toContain("\uFFFD");
    expect(getInitials("🙂 Sara")).not.toContain("\uFFFD");
  });

  it("caps the result at two code points when uppercasing expands it", () => {
    expect(getInitials("ß straße")).toBe("SS");
  });
});

describe("getAvatarGradient", () => {
  it("is deterministic for the same input", () => {
    expect(getAvatarGradient("kli-mixico")).toBe(getAvatarGradient("kli-mixico"));
  });

  it("always returns a gradient class", () => {
    expect(getAvatarGradient("someone")).toMatch(/^bg-gradient-to-br from-/);
  });
});
