// #339 - the friends page's sort, in one place so the "recent" order can be tested as a rule rather
// than through a Radix select in jsdom.
//
// The field is `friendship_updated_at`, not `created_at`: `get_my_friends` returns the last change to
// the friendship row (COALESCE(updated_at, created_at)), which is the closest thing this schema has to
// "became a friend recently". Until that column existed the sort read a field the RPC never returned,
// so `new Date("")` gave NaN, Array.sort treated NaN as 0, and choosing "Recent" did nothing.
import type { Friend } from "@/types/friend";

export type FriendSortOption = "name" | "recent";
export type FriendSortDirection = "asc" | "desc";

/** A timestamp for ordering, or null when the row carries none this code can read. */
function timestamp(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

/** A new array in the order the page shows: `name` by display name, `recent` by the friendship row. */
export function sortFriends(
  friends: Friend[],
  sortBy: FriendSortOption,
  sortDirection: FriendSortDirection
): Friend[] {
  // #339: rows without a readable timestamp are taken out before the comparison rather than given a
  // sentinel inside it. A sentinel would sort last in one direction and first in the other, because the
  // direction flips the whole comparison - an unknown row jumping to the top when someone toggles the
  // sort is the same surprise as a NULL ordering in SQL. They stay at the end either way.
  if (sortBy === "recent") {
    const dated = friends.filter((f) => timestamp(f.friendship_updated_at) !== null);
    const undated = friends.filter((f) => timestamp(f.friendship_updated_at) === null);

    dated.sort((a, b) => {
      const comparison =
        (timestamp(b.friendship_updated_at) ?? 0) - (timestamp(a.friendship_updated_at) ?? 0);
      return sortDirection === "asc" ? comparison : -comparison;
    });

    return [...dated, ...undated];
  }

  const result = [...friends];

  result.sort((a, b) => {
    const aName = a.friend_display_name || a.friend_username || "";
    const bName = b.friend_display_name || b.friend_username || "";
    const comparison = aName.localeCompare(bName);

    return sortDirection === "asc" ? comparison : -comparison;
  });

  return result;
}
