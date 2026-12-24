// @vitest-environment jsdom
// #112: the CSV wrote every amount with toFixed(2), so a JPY export carried decimals that cannot
// exist and a KWD export rounded. The columns now come from exact minor units and the currency's own
// exponent, and an amount that is not an amount of that currency leaves the cell empty rather than
// printing a zero the ledger does not contain.
import { describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({ blobs: [] as Blob[], names: [] as string[] }));

vi.mock("@/lib/export-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/export-shared")>();
  return {
    ...actual,
    downloadBlob: (blob: Blob, name: string) => {
      captured.blobs.push(blob);
      captured.names.push(name);
    },
  };
});

import { exportGroupBalancesCSV, exportGroupExpensesCSV } from "@/lib/export-csv";
import type { GroupExportData } from "@/lib/export-shared";

function data(currency: string, amounts: number[]): GroupExportData {
  return {
    group: { id: "g1", name: "Trip", currency } as GroupExportData["group"],
    members: [
      {
        id: "u1",
        display_name: "Owner",
        full_name: "Owner",
        username: "owner",
      } as GroupExportData["members"][number],
    ],
    expenses: amounts.map((amount, index) => ({
      id: `e${index}`,
      name: `expense ${index}`,
      amount,
      created_at: "2026-12-16T00:00:00.000Z",
      paid_by: "u1",
      category: "food",
    })) as GroupExportData["expenses"],
    balances: [
      {
        user_id: "u1",
        display_name: "Owner",
        total_paid: amounts.reduce((sum, value) => sum + value, 0),
        total_owed: 0,
        net_balance: amounts.reduce((sum, value) => sum + value, 0),
      },
    ] as unknown as GroupExportData["balances"],
    currencyBalances: null,
    plan: null,
    formerMembers: [],
    pendingSettlements: [],
    completedSettlements: [],
    totalGroupExpensesMinor: 0,
  };
}

async function blobText(blob: Blob): Promise<string> {
  // jsdom's Blob has no text(); FileReader is the portable way to read it here.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function csvOf(run: () => void): Promise<string[]> {
  captured.blobs.length = 0;
  run();
  const [blob] = captured.blobs;
  const text = (await blobText(blob)).replace(/^\uFEFF/, "");
  return text.split("\n").map((line) => line.trim());
}

describe("#112 the CSV export writes the currency's own precision", () => {
  it("keeps USD at two decimals and sums the total exactly", async () => {
    const lines = await csvOf(() => exportGroupExpensesCSV(data("USD", [0.1, 0.2])));

    expect(lines[1]).toContain("0.10");
    expect(lines[2]).toContain("0.20");
    // The float sum is 0.30000000000000004; the total column reads 0.30.
    expect(lines[3]).toContain("0.30");
    expect(lines[3]).not.toContain("0.30000000000000004");
  });

  it("writes JPY with no decimals and KWD with three", async () => {
    const jpy = await csvOf(() => exportGroupExpensesCSV(data("JPY", [1234, 1000])));
    expect(jpy[1]).toContain("1234");
    expect(jpy[1]).not.toContain("1234.00");
    expect(jpy[3]).toContain("2234");

    const kwd = await csvOf(() => exportGroupExpensesCSV(data("KWD", [1.234, 0.001])));
    expect(kwd[1]).toContain("1.234");
    expect(kwd[3]).toContain("1.235");
  });

  it("leaves the cell empty for an amount that is not an amount of that currency", async () => {
    const lines = await csvOf(() => exportGroupExpensesCSV(data("JPY", [2000.5])));

    // 2000.5 yen is not a yen amount, so the cell is empty rather than 2000.50 or 0.
    const cells = lines[1].split(",");
    expect(cells[cells.length - 2]).toBe("");
  });

  it("writes the balance columns with the same precision", async () => {
    const lines = await csvOf(() => exportGroupBalancesCSV(data("JPY", [1234])));

    expect(lines[1]).toContain("1234");
    expect(lines[1]).not.toContain("1234.00");
  });
});

// #619: `expenses.currency` is per row and the export wrote every row with the group's currency - the
// amount read with the group's exponent and the group's code in the Currency column. A JPY row in a
// USD group therefore left the app as "100.00 USD": a hundredfold, and labelled as the wrong currency.
describe("#619 a row is exported in the currency it was recorded in", () => {
  const mixed = () =>
    ({
      ...data("USD", []),
      expenses: [
        { id: "e0", name: "dollars", amount: 10, currency: "USD", created_at: "2026-12-16T00:00:00.000Z", paid_by: "u1", category: "food" },
        { id: "e1", name: "yen", amount: 100, currency: "JPY", created_at: "2026-12-16T00:00:00.000Z", paid_by: "u1", category: "food" },
      ],
    }) as unknown as GroupExportData;

  it("writes the row's own code in the Currency column", async () => {
    const lines = await csvOf(() => exportGroupExpensesCSV(mixed()));

    const yen = lines[2].split(",");
    expect(yen[yen.length - 1]).toBe("JPY");
    const dollars = lines[1].split(",");
    expect(dollars[dollars.length - 1]).toBe("USD");
  });

  it("writes the row's own amount, with that currency's precision", async () => {
    const lines = await csvOf(() => exportGroupExpensesCSV(mixed()));

    const yen = lines[2].split(",");
    // 100 yen is 100 minor units of JPY: no decimals, and not read at the dollar's two.
    expect(yen[yen.length - 2]).toBe("100");
  });

  it("keeps the single-currency TOTAL row exactly as it was, one row, the group's own", async () => {
    // The shape almost every group gets, pinned whole rather than by a substring: this is the line a
    // reader diffs against last month's export, so a change to its text, its position or its count has
    // to be a failing test rather than a surprise in a spreadsheet.
    const lines = await csvOf(() => exportGroupExpensesCSV(data("USD", [0.1, 0.2])));

    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe(",TOTAL (2 expenses),,,0.30,USD");
  });

  it("writes one TOTAL per currency, the group's first, each with its own count", async () => {
    const lines = await csvOf(() => exportGroupExpensesCSV(mixed()));

    // Group's currency first, then the others: the position a reader looks in is the same every time,
    // whatever order the rows arrived in.
    expect(lines[3]).toBe(",TOTAL (1 expense),,,10.00,USD");
    expect(lines[4]).toBe(",TOTAL (1 expense),,,100,JPY");
    expect(lines).toHaveLength(5);
  });

  it("keeps the group's currency first when its rows come last", async () => {
    // The same two rows in the other order: the TOTAL order follows the currency, not the rows, so
    // the group's line does not move to the bottom because the yen row happened to be written first.
    const flipped = {
      ...data("USD", []),
      expenses: [
        { id: "e1", name: "yen", amount: 100, currency: "JPY", created_at: "2026-12-16T00:00:00.000Z", paid_by: "u1", category: "food" },
        { id: "e0", name: "dollars", amount: 10, currency: "USD", created_at: "2026-12-16T00:00:00.000Z", paid_by: "u1", category: "food" },
      ],
    } as unknown as GroupExportData;

    const lines = await csvOf(() => exportGroupExpensesCSV(flipped));

    expect(lines[3]).toBe(",TOTAL (1 expense),,,10.00,USD");
    expect(lines[4]).toBe(",TOTAL (1 expense),,,100,JPY");
  });
});
