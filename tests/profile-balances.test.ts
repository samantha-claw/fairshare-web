import { describe, expect, it } from "vitest";
import { profileBalances, readProfileGroups } from "@/lib/profile/balances";

/**
 * The old browser formula, kept here only to show what it produced for the same ledger.
 * `hooks/use-profile.ts` used to compute exactly this from raw rows.
 */
function legacyNet(rows: {
  paid: number;
  settlementsSent: number;
  mySplits: number;
  settlementsReceived: number;
}) {
  return rows.paid + rows.settlementsSent - (rows.mySplits + rows.settlementsReceived);
}

describe("readProfileGroups: the profile reads the server's balance (#36)", () => {
  it("keeps the server's net_balance verbatim", () => {
    const [group] = readProfileGroups([
      {
        group_id: "g-1",
        group_name: "Trip",
        currency: "USD",
        created_at: "2026-12-01T00:00:00Z",
        net_balance: 12.34,
        other_currency_balances: [],
      },
    ]);
    expect(group).toEqual({
      group_id: "g-1",
      group_name: "Trip",
      currency: "USD",
      net_balance: 12.34,
      created_at: "2026-12-01T00:00:00Z",
    });
  });

  it("does not recompute a shares or percentage split, because the server already resolved it", () => {
    // A group whose only expense is split by percentage: 100 paid by me, 25% mine, 75% theirs.
    // expense_splits.amount is numeric NOT NULL and holds the resolved 25, so the legacy formula
    // happened to agree here. The point of the test is that nothing in the profile does the sum any
    // more: the server's 75 is what the page shows, and the split type never enters the client.
    const serverNet = 75;
    expect(legacyNet({ paid: 100, settlementsSent: 0, mySplits: 25, settlementsReceived: 0 })).toBe(
      serverNet
    );

    const [group] = readProfileGroups([
      { group_id: "g-1", group_name: "Trip", currency: "USD", created_at: "", net_balance: serverNet },
    ]);
    expect(group.net_balance).toBe(serverNet);
  });

  it("does not count a pending settlement, because neither side does", () => {
    // The legacy formula filtered status = 'completed', and so does group_balances ("only completed
    // settlements move money"). A pending settlement is in neither number, which is why this is not
    // one of the divergences: it is a case where the two already agreed.
    const serverNet = 50;
    expect(
      legacyNet({ paid: 100, settlementsSent: 0, mySplits: 50, settlementsReceived: 0 })
    ).toBe(serverNet);
  });

  it("keeps a legacy multi-currency bucket out of the group's balance instead of adding it", () => {
    // This is where the old formula really disagreed. It summed every amount with no currency at
    // all, so a group holding EUR 40 beside its USD rows produced one mixed number. The server
    // reports the group-currency balance in net_balance and the EUR bucket beside it, and those are
    // never added together.
    const [group] = readProfileGroups([
      {
        group_id: "g-1",
        group_name: "Legacy trip",
        currency: "USD",
        created_at: "",
        net_balance: 10,
        other_currency_balances: [{ currency: "EUR", net_balance: 40 }],
      },
    ]);
    expect(group.net_balance).toBe(10);
    expect(group.currency).toBe("USD");
  });

  it("passes a two-decimal balance through unchanged, so the float sum it replaces never reaches the screen", () => {
    // What this checks is the pass-through, not a recomputation: the mapper never sees the rows, so
    // it cannot float-sum them. The comparison is here because it is the reason the change matters.
    const [group] = readProfileGroups([
      { group_id: "g-1", group_name: "Coffee", currency: "USD", created_at: "", net_balance: 0.3 },
    ]);
    expect(group.net_balance).toBe(0.3);
    expect(0.1 + 0.2).not.toBe(0.3);
  });

  it("accepts a numeric that arrived as a string", () => {
    const [group] = readProfileGroups([
      { group_id: "g-1", group_name: "Trip", currency: "USD", created_at: "", net_balance: "-12.50" },
    ]);
    expect(group.net_balance).toBe(-12.5);
  });

  it("falls back rather than inventing values for a partial row", () => {
    const [group] = readProfileGroups([
      { group_id: "g-1", group_name: null, currency: null, created_at: null, net_balance: null },
    ]);
    expect(group).toEqual({
      group_id: "g-1",
      group_name: "",
      currency: "USD",
      net_balance: 0,
      created_at: "",
    });
  });

  it("drops a row with no group id instead of rendering a blank card", () => {
    expect(readProfileGroups([{ group_name: "ghost" }, null, { group_id: "g-2", net_balance: 5 }])).toHaveLength(1);
  });

  it("returns nothing for a payload that is not an array", () => {
    expect(readProfileGroups(undefined)).toEqual([]);
    expect(readProfileGroups(null)).toEqual([]);
    expect(readProfileGroups({ groups: [] })).toEqual([]);
    expect(readProfileGroups("nope")).toEqual([]);
  });
});

describe("profileBalances: derived from the server's per-group balance only (#36, #112)", () => {
  const groups = [
    { group_id: "g-1", group_name: "A", currency: "USD", net_balance: 30, created_at: "" },
    { group_id: "g-2", group_name: "B", currency: "USD", net_balance: -12.5, created_at: "" },
    { group_id: "g-3", group_name: "C", currency: "USD", net_balance: 0, created_at: "" },
  ];

  it("splits what is owed to me from what I owe, and nets them, in minor units", () => {
    expect(profileBalances(groups)).toEqual({
      owedToMe: [{ currency: "USD", minor: 3000 }],
      iOwe: [{ currency: "USD", minor: 1250 }],
      net: [{ currency: "USD", minor: 1750 }],
      skipped: 0,
    });
  });

  it("is empty for a user with no groups", () => {
    expect(profileBalances([])).toEqual({ owedToMe: [], iOwe: [], net: [], skipped: 0 });
  });

  it("counts a settled group as nothing on either side", () => {
    const settled = [{ ...groups[2] }];
    expect(profileBalances(settled)).toEqual({ owedToMe: [], iOwe: [], net: [], skipped: 0 });
  });

  it("keeps two currencies apart instead of adding them (#112)", () => {
    const mixed = [
      { group_id: "g-1", group_name: "A", currency: "USD", net_balance: 30, created_at: "" },
      { group_id: "g-2", group_name: "B", currency: "EGP", net_balance: 500, created_at: "" },
    ];

    // 530 is what the old total said, in whichever currency came first.
    expect(profileBalances(mixed).owedToMe).toEqual([
      { currency: "EGP", minor: 50000 },
      { currency: "USD", minor: 3000 },
    ]);
  });
});
