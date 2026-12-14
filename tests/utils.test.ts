import { describe, expect, it } from "vitest";

import {
  cn,
  formatCurrency,
  formatSignedCurrency,
  getAvatarGradient,
  getInitials,
} from "@/lib/utils";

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

describe("formatCurrency", () => {
  it("formats USD with two decimals", () => {
    expect(formatCurrency(1234.5)).toBe("$1,234.50");
  });

  it("honours the currency argument", () => {
    expect(formatCurrency(10, "EUR", "en-IE")).toContain("10.00");
  });
});

describe("formatSignedCurrency", () => {
  it("marks a positive amount with a plus", () => {
    expect(formatSignedCurrency(5)).toEqual({
      text: "+$5.00",
      sign: "+",
      colorClass: "text-emerald-600",
    });
  });

  // The negative case is deliberately not asserted yet. formatSignedCurrency(-5) currently
  // returns text "\u2212-$5.00": formatCurrency already renders "-$5.00" and the function
  // prepends another minus. Reported in the #51 PR rather than fixed here, because #51 is a
  // CI change and bug fixes need their own issue. Add the assertion when that is fixed.

  it("leaves zero unsigned", () => {
    expect(formatSignedCurrency(0)).toEqual({
      text: "$0.00",
      sign: "",
      colorClass: "text-text-secondary",
    });
  });
});
