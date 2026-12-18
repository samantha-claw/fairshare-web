// @vitest-environment jsdom
// #44 — the channel had one listener with no filter, on `expense_splits`, so any split change anywhere
// in the database refetched every open group page. These pin the property that matters: every listener
// this hook registers is scoped to the group it is rendering, and the unfiltered one does not come back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

const GROUP_ID = "99999999-8888-7777-6666-555555555555";

type Listener = { event: string; config: Record<string, unknown>; handler: () => void };

const h = vi.hoisted(() => ({
  listeners: [] as Listener[],
  subscribed: 0,
  removed: [] as unknown[],
  channelName: "",
}));

vi.mock("@/lib/supabase/client", () => {
  const channel = (name: string) => {
    h.channelName = name;
    const chain: Record<string, unknown> = {};
    chain.on = (event: string, config: Record<string, unknown>, handler: () => void) => {
      h.listeners.push({ event, config, handler });
      return chain;
    };
    chain.subscribe = () => {
      h.subscribed += 1;
      return chain;
    };
    return chain;
  };

  return {
    createClient: () => ({
      channel,
      removeChannel: (c: unknown) => {
        h.removed.push(c);
      },
    }),
  };
});

import { useGroupRealtime } from "@/hooks/group/use-group-realtime";

beforeEach(() => {
  h.listeners = [];
  h.subscribed = 0;
  h.removed = [];
  h.channelName = "";
});

afterEach(cleanup);

describe("#44 the group channel only listens to this group", () => {
  it("filters every listener by the group it is rendering", () => {
    renderHook(() => useGroupRealtime(GROUP_ID, () => {}));

    expect(h.listeners.length).toBeGreaterThan(0);
    for (const listener of h.listeners) {
      expect(listener.config.filter, JSON.stringify(listener.config)).toBe(
        `group_id=eq.${GROUP_ID}`
      );
      expect(listener.config.schema).toBe("public");
    }
  });

  it("does not listen to expense_splits, which has no group_id to filter on", () => {
    renderHook(() => useGroupRealtime(GROUP_ID, () => {}));

    const tables = h.listeners.map((l) => l.config.table);
    // The splits listener is redundant: every write to that table happens in the same transaction as
    // a write to the `expenses` row this channel already watches.
    expect(tables).not.toContain("expense_splits");
    expect(tables).toEqual(["expenses", "settlements", "activity_log", "group_members"]);
  });

  it("subscribes once and refetches when a filtered change arrives", () => {
    const refetch = vi.fn();
    renderHook(() => useGroupRealtime(GROUP_ID, refetch));

    expect(h.subscribed).toBe(1);
    h.listeners[0].handler();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("removes the channel on unmount", () => {
    const { unmount } = renderHook(() => useGroupRealtime(GROUP_ID, () => {}));
    unmount();
    expect(h.removed).toHaveLength(1);
  });
});
