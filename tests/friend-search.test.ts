// [API] #105: the friend search's combination rule.
//
// These test the decision logic only - which row goes where, and when the exact lookup is worth
// asking. They do not call Supabase and no test in this repo does, so what is proven here is the
// merge, not the RPC. The RPC's own behaviour is covered by supabase/tests/exact_username_lookup.sql,
// which the Migrations job runs.

import { describe, expect, it } from "vitest";

import {
  combineSearchResults,
  shouldLookupExactUsername,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from "@/lib/friend-search";

interface Row {
  id: string;
  username: string;
}

const sam: Row = { id: "u-sam", username: "sam" };
const sammy: Row = { id: "u-sammy", username: "sammy" };
const samuel: Row = { id: "u-samuel", username: "samuel" };

describe("combineSearchResults", () => {
  it("pins an exact hit that the prefix search could not see", () => {
    expect(combineSearchResults([sam], [sammy, samuel])).toEqual([sam, sammy, samuel]);
  });

  it("de-duplicates when both lookups return the same public profile", () => {
    expect(combineSearchResults([sam], [sam, sammy])).toEqual([sam, sammy]);
  });

  it("leaves the prefix list alone when the exact lookup found nothing", () => {
    expect(combineSearchResults([], [sammy, samuel])).toEqual([sammy, samuel]);
    expect(combineSearchResults(null, [sammy, samuel])).toEqual([sammy, samuel]);
  });

  it("returns the exact hit on its own when the prefix list is empty", () => {
    expect(combineSearchResults([sam], [])).toEqual([sam]);
    expect(combineSearchResults([sam], null)).toEqual([sam]);
  });

  it("drops a friend or self from both lists", () => {
    expect(combineSearchResults([sam], [sam, sammy], ["u-sam"])).toEqual([sammy]);
    expect(combineSearchResults([sammy], [sammy, samuel], ["u-sammy", "u-self"])).toEqual([
      samuel,
    ]);
  });

  it("returns nothing when there is nothing to return", () => {
    expect(combineSearchResults(null, null)).toEqual([]);
    expect(combineSearchResults([], [])).toEqual([]);
  });

  it("keeps the prefix order below the exact hit", () => {
    expect(combineSearchResults([samuel], [sammy, samuel, sam])).toEqual([
      samuel,
      sammy,
      sam,
    ]);
  });
});

describe("shouldLookupExactUsername", () => {
  it("asks for anything that could be a username", () => {
    expect(shouldLookupExactUsername("abc")).toBe(true);
    expect(shouldLookupExactUsername("a".repeat(USERNAME_MAX_LENGTH))).toBe(true);
    expect(shouldLookupExactUsername("  sam  ")).toBe(true);
  });

  it("skips lengths no username can have", () => {
    expect(shouldLookupExactUsername("")).toBe(false);
    expect(shouldLookupExactUsername("   ")).toBe(false);
    expect(shouldLookupExactUsername("a")).toBe(false);
    expect(shouldLookupExactUsername("ab")).toBe(false);
    expect(shouldLookupExactUsername("a".repeat(USERNAME_MIN_LENGTH - 1))).toBe(false);
    expect(shouldLookupExactUsername("a".repeat(USERNAME_MAX_LENGTH + 1))).toBe(false);
  });
});
