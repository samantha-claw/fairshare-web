// @vitest-environment node
// #660: a group's badge is one character. `group_name.charAt(0)` gave it the name's punctuation, so
// `[AUDIT] UI audit 2026-12-12` showed a lone `[` - and a lone `[` in an RTL paragraph is a mirrored
// character, so it painted `]`. The rule is: a leading bracketed prefix is a tag, not the name; then
// the first letter or digit; then, only if the name has neither, its first character.
import { describe, expect, it } from "vitest";
import { groupBadgeLetter } from "@/lib/group-badge";

describe("#660 the badge letter comes from the name, not from its punctuation", () => {
  it("skips a leading tag, which is the defect", () => {
    expect(groupBadgeLetter("[AUDIT] UI audit 2026-12-12")).toBe("U");
    expect(groupBadgeLetter("(Trip) Cabin")).toBe("C");
    expect(groupBadgeLetter("[A] (B) Name")).toBe("N");
  });

  it("skips leading punctuation and whitespace when there is no tag", () => {
    expect(groupBadgeLetter("  -  flatmates")).toBe("F");
    expect(groupBadgeLetter("!!! important")).toBe("I");
  });

  it("takes the first letter of an ordinary name, upper-cased", () => {
    expect(groupBadgeLetter("cabin trip")).toBe("C");
    expect(groupBadgeLetter("Dinner")).toBe("D");
  });

  it("takes a digit when the name starts with one", () => {
    expect(groupBadgeLetter("2026 ski trip")).toBe("2");
    expect(groupBadgeLetter("3 flatmates")).toBe("3");
  });

  it("handles an Arabic name, which `\\w` would have missed", () => {
    expect(groupBadgeLetter("رحلة القاهرة")).toBe("ر");
    expect(groupBadgeLetter("[رحلة] القاهرة")).toBe("ا");
  });

  it("still shows a badge for a name that is only a tag, and never an empty one for a non-empty name", () => {
    expect(groupBadgeLetter("[AUDIT]")).toBe("A");
    expect(groupBadgeLetter("!!!")).toBe("!");
  });

  it("is empty only for an empty name", () => {
    expect(groupBadgeLetter("")).toBe("");
    expect(groupBadgeLetter("   ")).toBe("");
    expect(groupBadgeLetter(null)).toBe("");
    expect(groupBadgeLetter(undefined)).toBe("");
  });
});
