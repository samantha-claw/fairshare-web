// #460 — the rule middleware uses to answer a malformed group id with a real 404, tested without a
// server. The status itself is asserted on the wire in scripts/wire-status.mjs; what is testable
// here is which paths the rule claims, because a rule that claims too much would 404 a real screen
// and a rule that claims too little leaves the 200 the issue is about.
import { describe, expect, it } from "vitest";
import { isGroupIdShaped, malformedGroupPath, wellFormedGroupPath } from "@/lib/group-path";

const UUID = "11111111-1111-1111-1111-111111111111";

describe("isGroupIdShaped", () => {
  it("accepts a canonical uuid", () => {
    expect(isGroupIdShaped(UUID)).toBe(true);
    expect(isGroupIdShaped("A987FBC9-4BED-3078-CF07-9141BA07C9F3")).toBe(true);
  });

  it("rejects anything else, including near misses", () => {
    for (const id of [
      "nope",
      "not-a-uuid",
      "",
      "1111",
      "11111111-1111-1111-1111-11111111111", // 11 in the last group
      "11111111-1111-1111-1111-1111111111111", // 13 in the last group
      "1111111g-1111-1111-1111-111111111111", // g is not hex
      "11111111111111111111111111111111", // no dashes
      `${UUID}x`,
    ]) {
      expect(isGroupIdShaped(id), id).toBe(false);
    }
  });
});

describe("malformedGroupPath", () => {
  it("claims a group path whose id is not a uuid, in either locale", () => {
    expect(malformedGroupPath("/en/dashboard/groups/nope")).toEqual({ locale: "en", id: "nope" });
    expect(malformedGroupPath("/ar/dashboard/groups/not-a-uuid")).toEqual({
      locale: "ar",
      id: "not-a-uuid",
    });
  });

  it("claims nothing when the id could be a group", () => {
    // A uuid-shaped id may be a deleted group or one this user is not in; deciding that needs a
    // read, and this rule deliberately does not read.
    expect(malformedGroupPath(`/en/dashboard/groups/${UUID}`)).toBeNull();
  });

  it("leaves the static sibling route alone", () => {
    expect(malformedGroupPath("/en/dashboard/groups/new")).toBeNull();
    expect(malformedGroupPath("/ar/dashboard/groups/new")).toBeNull();
  });

  it("leaves the list and the rest of the app alone", () => {
    for (const path of [
      "/en/dashboard/groups",
      "/en/dashboard",
      "/en",
      "/",
      "/en/dashboard/groups/new/anything",
    ]) {
      expect(malformedGroupPath(path), path).toBeNull();
    }
  });

  it("leaves a pathless URL to the locale redirect", () => {
    // next-intl turns /dashboard/groups/nope into /en/dashboard/groups/nope. Rewriting first would
    // answer the pathless URL instead of redirecting it, so the rule stays out of that request.
    expect(malformedGroupPath("/dashboard/groups/nope")).toBeNull();
  });

  it("claims deeper paths under a malformed id, as a choice: no group means no subpage", () => {
    expect(malformedGroupPath("/en/dashboard/groups/nope/expenses")).toEqual({
      locale: "en",
      id: "nope",
    });
    expect(malformedGroupPath("/ar/dashboard/groups/not-a-uuid/anything/else")).toEqual({
      locale: "ar",
      id: "not-a-uuid",
    });
  });

  it("ignores other locales and other sections", () => {
    for (const path of [
      "/fr/dashboard/groups/nope",
      "/en/dashboard/friends/nope",
      "/en/settings/nope",
      "/en/dashboard/groups/nope/extra", // still the group path: the id is what is checked
    ]) {
      const result = malformedGroupPath(path);
      if (path === "/en/dashboard/groups/nope/extra") {
        expect(result).toEqual({ locale: "en", id: "nope" });
      } else {
        expect(result, path).toBeNull();
      }
    }
  });
});

// The other half of the rule: the paths whose id could name a group. Middleware marks these so the
// not-found boundary renders the group card, and it must mark exactly these - a malformed id is
// already answered by the rewrite above it, and anything that is not a group path must not be
// marked at all, or an unrelated 404 would offer "back to groups".
describe("wellFormedGroupPath", () => {
  it("claims a locale-prefixed group path with a uuid id", () => {
    expect(wellFormedGroupPath(`/en/dashboard/groups/${UUID}`)).toEqual({ locale: "en", id: UUID });
    expect(wellFormedGroupPath(`/ar/dashboard/groups/${UUID}/expenses`)).toEqual({
      locale: "ar",
      id: UUID,
    });
  });

  it("leaves everything else alone", () => {
    for (const path of [
      "/en/dashboard/groups",
      "/en/dashboard/groups/new",
      "/en/dashboard/groups/nope",
      "/en/dashboard/groups/11111111-1111-1111-1111-11111111111",
      "/fr/dashboard/groups/" + UUID,
      "/en/dashboard/friends/" + UUID,
      "/en/dashboard",
      "/",
    ]) {
      expect(wellFormedGroupPath(path), path).toBeNull();
    }
  });
});
