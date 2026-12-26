// @vitest-environment node
// #171 - the dashboard's range selector filtered groups by `created_at`, so "Last 7 days" meant
// "groups created in the last 7 days". A group used every day for a year dropped off the dashboard
// and a group created yesterday with nothing in it appeared.
//
// These are the client-side cases. The reader's half - that `last_activity_at` is the newest expense
// or settlement rather than anything derived from the recent-expenses list - is pinned by
// supabase/tests/dashboard_last_activity.sql, because only the database can say what the reader
// returns.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGroupsInRange } from "@/lib/dashboard-range";

const NOW = new Date("2026-12-26T12:00:00Z").getTime();
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

function group(id: string, created_at: string, last_activity_at?: string | null) {
  return { group_id: id, created_at, last_activity_at };
}

const ids = (groups: { group_id: string }[]) => groups.map((g) => g.group_id);

describe("#171 the range selector filters activity, not creation date", () => {
  it("lists a group whose only activity inside the window is a settlement, however old the group is", () => {
    // The case the reader's fixture is built around: the group is a year old and nothing about it has
    // changed except that somebody settled up three days ago.
    const groups = [group("settled", daysAgo(400), daysAgo(3))];
    expect(ids(getGroupsInRange("7", groups))).toEqual(["settled"]);
  });

  it("leaves out a group created inside the window that has never been used", () => {
    // The other half of the same defect: creation is not use. `null` is the reader saying it looked
    // and found no expense and no settlement.
    const groups = [group("fresh", daysAgo(1), null)];
    expect(ids(getGroupsInRange("7", groups))).toEqual([]);
    expect(ids(getGroupsInRange("30", groups))).toEqual([]);
  });

  it("lists a group created long ago with an expense inside the window", () => {
    const groups = [group("active", daysAgo(400), daysAgo(2))];
    expect(ids(getGroupsInRange("7", groups))).toEqual(["active"]);
  });

  it("keeps a group whose last activity is outside the window out of it, and lists it under 30", () => {
    const groups = [group("mid", daysAgo(400), daysAgo(20))];
    expect(ids(getGroupsInRange("7", groups))).toEqual([]);
    expect(ids(getGroupsInRange("30", groups))).toEqual(["mid"]);
  });

  it("falls back to created_at when the payload has no last_activity_at at all", () => {
    // An RPC shape that predates the field, or the migration rolled back. Absent must not mean "never
    // used": that would empty the dashboard for every group at once.
    const groups = [group("recent", daysAgo(3)), group("ancient", daysAgo(400))];
    expect(ids(getGroupsInRange("7", groups))).toEqual(["recent"]);
  });

  it("keeps the reader's order rather than re-sorting", () => {
    const groups = [
      group("newest", daysAgo(400), daysAgo(1)),
      group("older", daysAgo(400), daysAgo(5)),
    ];
    expect(ids(getGroupsInRange("7", groups))).toEqual(["newest", "older"]);
  });

  it("reads anything other than 30 as the seven-day default the selector offers", () => {
    const groups = [group("mid", daysAgo(400), daysAgo(20))];
    expect(ids(getGroupsInRange("", groups))).toEqual([]);
    expect(ids(getGroupsInRange("7", groups))).toEqual([]);
    expect(ids(getGroupsInRange("30", groups))).toEqual(["mid"]);
  });

  it("treats an unparseable date as no activity rather than as the epoch, which would list it", () => {
    const groups = [group("broken", daysAgo(1), "not a date")];
    expect(ids(getGroupsInRange("7", groups))).toEqual([]);
  });
});
