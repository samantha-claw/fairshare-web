// ==========================================
// 📦 IMPORTS
// ==========================================
// (none — pure functions)

// ==========================================
// 🧩 TYPES
// ==========================================

/** The dates the dashboard's range filter reads, as `get_dashboard_data()` returns them. */
export interface DatedGroup {
  created_at?: string;
  /**
   * #171: when the group was last used - its newest expense or settlement.
   *
   * Optional because a payload from an RPC shape that predates the field does not carry it, and the
   * filter has to keep working if the migration is ever rolled back. `null` is a different thing from
   * absent: it means the reader looked and the group has never been used, which is not activity.
   */
  last_activity_at?: string | null;
}

// ==========================================
// ⚙️ LOGIC
// ==========================================

function parseGroupDate(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * #171: is this group's last activity inside the window?
 *
 * The range selector means "the groups I used in the last N days", so the date it reads is the last
 * activity, not the creation date. Reading creation date put a group used every day for a year out of
 * "Last 7 days" and a group created yesterday with nothing in it in.
 */
function activeInRange(group: DatedGroup, startDate: number): boolean {
  // Never used: the reader says so explicitly, and no window contains an activity that did not happen.
  if (group.last_activity_at === null) return false;
  // Absent is not "never used" - it is a payload that predates the field, so it falls back to the date
  // this screen filtered on before, rather than emptying the dashboard.
  return parseGroupDate(group.last_activity_at ?? group.created_at) >= startDate;
}

/**
 * The groups used inside the window, in the order the reader sent them (most recently active first).
 *
 * Anything but "30" reads as the default seven days, which is the two options the selector offers.
 */
export function getGroupsInRange<T extends DatedGroup>(range: string, groups: T[]): T[] {
  const days = range === "30" ? 30 : 7;
  const startDate = Date.now() - days * 24 * 60 * 60 * 1000;
  return groups.filter((group) => activeInRange(group, startDate));
}
