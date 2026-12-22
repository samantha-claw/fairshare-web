// #339 - the friends page offered a "Recent" sort that could not change anything: it ordered on
// `created_at`, a field `get_my_friends` never returned, so every comparison was `NaN`, `Array.sort`
// treated that as 0, and the list stayed in whatever order it arrived in.
//
// These tests assert the order, not the field's existence. The scenario is the one the SQL side
// mutates on: a friendship created in October but accepted just now has to sort above one accepted two
// days ago, because "recently added" means "became a friend recently", not "the row was created
// recently". A test that only checked `friendship_updated_at` were read would pass on a comparator that
// ordered by the wrong end of it.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sortFriends } from "@/lib/friends-sort";
import type { Friend } from "@/types/friend";

function friend(username: string, friendship_updated_at?: string): Friend {
  return {
    friend_id: `id-${username}`,
    friend_username: username,
    friend_display_name: username,
    friend_avatar_url: "",
    friendship_updated_at,
  };
}

// October request, accepted a moment ago: the row is old, the friendship is new.
const JUST_ACCEPTED = friend("just_accepted", "2026-12-22T18:00:00Z");
// Requested and accepted two days ago.
const TWO_DAYS_AGO = friend("two_days_ago", "2026-12-20T09:00:00Z");

const usernames = (friends: Friend[]) => friends.map((f) => f.friend_username);

describe("#339 the Recent sort orders by when the friendship changed", () => {
  // The page's "asc" on Recent means newest first - that is how the control read before #339 and this
  // change does not renumber it. The tests pin the order each direction produces, not the label.
  it("puts an October request accepted just now above one accepted two days ago", () => {
    // Arrives in the "wrong" order on purpose: an old row first would also pass if the sort did nothing.
    const sorted = sortFriends([TWO_DAYS_AGO, JUST_ACCEPTED], "recent", "asc");
    expect(usernames(sorted)).toEqual(["just_accepted", "two_days_ago"]);
  });

  it("reverses when the direction flips", () => {
    const sorted = sortFriends([JUST_ACCEPTED, TWO_DAYS_AGO], "recent", "desc");
    expect(usernames(sorted)).toEqual(["two_days_ago", "just_accepted"]);
  });

  it("does not mutate the array it is given", () => {
    const input = [TWO_DAYS_AGO, JUST_ACCEPTED];
    sortFriends(input, "recent", "desc");
    expect(usernames(input)).toEqual(["two_days_ago", "just_accepted"]);
  });

  it("keeps a row with no timestamp last in both directions, instead of going back to a NaN no-op", () => {
    const noStamp = friend("no_stamp");
    // Both directions: a sentinel inside the comparison would sort last in one and first in the other,
    // because the direction flips the whole comparison.
    expect(usernames(sortFriends([noStamp, TWO_DAYS_AGO], "recent", "asc"))).toEqual([
      "two_days_ago",
      "no_stamp",
    ]);
    expect(usernames(sortFriends([noStamp, TWO_DAYS_AGO], "recent", "desc"))).toEqual([
      "two_days_ago",
      "no_stamp",
    ]);
    // And with more than one dated row, so it is not an artefact of a two-element list.
    expect(
      usernames(sortFriends([noStamp, TWO_DAYS_AGO, JUST_ACCEPTED], "recent", "desc"))
    ).toEqual(["two_days_ago", "just_accepted", "no_stamp"]);
  });

  it("still sorts by name when that is what the control says", () => {
    const zed = friend("zed", "2026-12-22T18:00:00Z");
    const amy = friend("amy", "2026-12-20T09:00:00Z");
    expect(usernames(sortFriends([zed, amy], "name", "asc"))).toEqual(["amy", "zed"]);
  });

  it("reads the friendship field, and the page no longer casts to created_at", () => {
    const sorter = readFileSync(resolve(process.cwd(), "lib/friends-sort.ts"), "utf8");
    const page = readFileSync(
      resolve(process.cwd(), "app/[locale]/dashboard/friends/page.tsx"),
      "utf8"
    );
    expect(sorter).toContain("friendship_updated_at");
    // The prose may name the old field; the code must not read it.
    expect(sorter).not.toContain(".created_at");
    expect(page).toContain("sortFriends");
    expect(page).not.toContain(".created_at");
  });
});
