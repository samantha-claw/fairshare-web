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

/** A timestamp for ordering, or -Infinity when the row has none - a missing one sorts last, not first. */
function timestamp(value: string | undefined): number {
  if (!value) return -Infinity;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? -Infinity : parsed;
}

/** A new array in the order the page shows: `name` by display name, `recent` by the friendship row. */
export function sortFriends(
  friends: Friend[],
  sortBy: FriendSortOption,
  sortDirection: FriendSortDirection
): Friend[] {
  const result = [...friends];

  result.sort((a, b) => {
    let comparison = 0;

    switch (sortBy) {
      case "name": {
        const aName = a.friend_display_name || a.friend_username || "";
        const bName = b.friend_display_name || b.friend_username || "";
        comparison = aName.localeCompare(bName);
        break;
      }
      case "recent": {
        comparison = timestamp(b.friendship_updated_at) - timestamp(a.friendship_updated_at);
        break;
      }
    }

    return sortDirection === "asc" ? comparison : -comparison;
  });

  return result;
}
