// @vitest-environment jsdom
// #485 — the Leave button was decided from `balances`, which keeps its old single-currency meaning,
// while `leave_group` refuses on any non-zero bucket in any currency. A member whose current-currency
// net was zero but who still held money in an older bucket saw an enabled Leave button and a refusal.
//
// These tests drive the real hook with a mocked RPC and assert the value the button reads, so the rule
// is pinned to the same data the server reads rather than to the shape of the display.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  details: null as Record<string, unknown> | null,
}));

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/x", useSearchParams: () => new URLSearchParams() };
});

vi.mock("@/i18n/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: () => {} };
  return { useRouter: () => router, Link: "a", usePathname: () => "/dashboard/groups/x" };
});

vi.mock("@/lib/supabase/client", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const method of ["select", "eq", "or", "in", "order", "range", "limit", "delete", "update", "insert", "upsert", "single", "maybeSingle"]) {
      c[method] = () => c;
    }
    (c as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve);
    return c;
  };
  // The real `createClient` is a module-level singleton (lib/supabase/client.ts) and `useGroupData`
  // lists it in a `useCallback` dependency, so a factory that minted a new client per call would
  // rebuild `fetchData` on every render and re-run the effect forever. Same object, every call.
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    rpc: async (name: string) =>
      name === "get_group_details" ? { data: h.details, error: null } : { data: [], error: null },
    from: () => chain(),
  };
  return { createClient: () => client };
});

import { useGroupData } from "@/hooks/group/use-group-data";

function Probe() {
  const data = useGroupData(GROUP_ID);
  return (
    <span data-testid="probe">
      {data.loading ? "loading" : `canLeave=${String(data.canLeave)} net=${data.myNetBalance}`}
    </span>
  );
}

function detailsWith(balances: unknown[], byCurrency: unknown[] | null) {
  return {
    group: { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: "someone-else" },
    members: [],
    expenses: [],
    balances,
    balances_by_currency: byCurrency,
    pending_settlements: [],
    completed_settlements: [],
    invite: null,
  };
}

async function canLeaveWith(details: Record<string, unknown>) {
  h.details = details;
  render(<Probe />);
  await waitFor(() => expect(screen.getByTestId("probe").textContent).toMatch(/canLeave=/));
  return screen.getByTestId("probe").textContent;
}

afterEach(() => {
  cleanup();
});

describe("#485 Leave is offered only when every currency bucket is settled", () => {
  it("does not offer Leave when the current currency is settled but an older bucket is not", async () => {
    const text = await canLeaveWith(
      detailsWith(
        [{ user_id: ME, net_balance: 0 }],
        [
          { user_id: ME, net_balance: 0, currency: "USD" },
          { user_id: ME, net_balance: 1250, currency: "EUR" },
        ]
      )
    );

    // The defect: `balances` alone said settled, so the button was live and the server refused.
    expect(text).toBe("canLeave=false net=0");
  });

  it("offers Leave when every bucket is settled", async () => {
    const text = await canLeaveWith(
      detailsWith(
        [{ user_id: ME, net_balance: 0 }],
        [
          { user_id: ME, net_balance: 0, currency: "USD" },
          { user_id: ME, net_balance: 0, currency: "EUR" },
        ]
      )
    );

    expect(text).toBe("canLeave=true net=0");
  });

  it("falls back to the single-currency figure when the per-currency rows are not there", async () => {
    const text = await canLeaveWith(detailsWith([{ user_id: ME, net_balance: 0 }], null));

    expect(text).toBe("canLeave=true net=0");
  });

  it("still refuses when the single-currency balance is the one that is not settled", async () => {
    const text = await canLeaveWith(detailsWith([{ user_id: ME, net_balance: -500 }], null));

    expect(text).toBe("canLeave=false net=-500");
  });
});
