// #477: the expense action dropped the SQLSTATE on its way out of the server action.
//
// `saveExpense` turned every RPC failure into `{ code: "rpc_error", message: error.message }`, so the
// only thing a caller could branch on was the generic bucket, and `use-group-expenses` did exactly
// that - `isArchivedGroupRefusal({ code: result.code })`, where `result.code` is `"rpc_error"` and can
// never be `P0256`. The archived-group refusal therefore reached the reader as the database's own
// prose instead of the localised sentence, on every expense write against an archived group.
//
// These cases pin the boundary: the SQLSTATE survives, the generic `code` stays for existing callers,
// and the caller is wired to the field that actually carries it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: h.getUser }, from: h.from, rpc: h.rpc }),
}));

import { saveExpense } from "@/app/[locale]/dashboard/groups/[id]/expense-actions";

/** A client whose group read succeeds and whose writes answer with the error each case wants. */
function clientWith(rpcResult: { data?: unknown; error: { code?: string; message: string } }) {
  h.from.mockImplementation(() => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: { id: "g1", currency: "USD" }, error: null }),
    };
    return chain;
  });
  h.rpc.mockResolvedValue(rpcResult);
}

const REQUEST = {
  groupId: "g1",
  expenseId: null,
  name: "Dinner",
  amount: "10.00",
  paidBy: "u1",
  category: null,
  splitType: "equal" as const,
  participants: [{ userId: "u1", amount: "10.00" }],
};

beforeEach(() => {
  h.rpc.mockReset();
  h.from.mockReset();
  h.getUser.mockReset();
  h.getUser.mockResolvedValue({ data: { user: { id: "u1" } } });
});

describe("#477 the expense action keeps the SQLSTATE", () => {
  it("carries P0256 through instead of only the generic rpc_error bucket", async () => {
    clientWith({ error: { code: "P0256", message: "Group is archived" } });

    const result = await saveExpense(REQUEST);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("rpc_error"); // existing callers keep their branch
    expect(result.sqlState).toBe("P0256"); // and the code is no longer lost
  });

  it("carries any other SQLSTATE too, so the field is not a special case for one refusal", async () => {
    clientWith({ error: { code: "42501", message: "permission denied" } });

    const result = await saveExpense(REQUEST);

    if (result.ok) throw new Error("expected a failure");
    expect(result.sqlState).toBe("42501");
  });

  it("leaves the field absent when the driver sends no code", async () => {
    clientWith({ error: { message: "network" } });

    const result = await saveExpense(REQUEST);

    if (result.ok) throw new Error("expected a failure");
    expect(result.code).toBe("rpc_error");
    expect(result.sqlState).toBeUndefined();
  });

  it("treats an empty-string code as no code, so the field is never an empty string", async () => {
    // The body says the field is omitted rather than empty. `??` alone would let "" through, so the
    // two conversion sites test the code rather than its nullishness.
    clientWith({ error: { code: "", message: "network" } });

    const result = await saveExpense(REQUEST);

    if (result.ok) throw new Error("expected a failure");
    expect(result.sqlState).toBeUndefined();
  });

  it("carries P0256 on the keep-stored edit path, the second conversion site", async () => {
    // Same money and a different name, so `decideSave` answers keep-stored and the request goes
    // through expense-actions.ts:218 rather than the add/edit ternary at :269. Reverting :218 alone
    // leaves every other case in this file green, which is exactly why this one exists.
    h.from.mockImplementation((table: string) => {
      if (table === "expenses") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({
            data: {
              id: "e1",
              amount: "10.00",
              name: "Dinner",
              paid_by: "u1",
              category: null,
              split_type: "equal",
            },
            error: null,
          }),
        };
        return chain;
      }
      if (table === "expense_splits") {
        const chain = {
          select: () => chain,
          // loadStoredExpense awaits the query after `.eq`, so this one resolves rather than
          // returning a maybeSingle.
          eq: async () => ({
            data: [{ user_id: "u1", amount: "10.00", shares: null, percentage: null }],
            error: null,
          }),
        };
        return chain;
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { id: "g1", currency: "USD" }, error: null }),
      };
      return chain;
    });
    h.rpc.mockResolvedValue({ error: { code: "P0256", message: "Group is archived" } });

    const result = await saveExpense({ ...REQUEST, expenseId: "e1", name: "Dinner renamed" });

    if (result.ok) throw new Error("expected a failure");
    expect(result.code).toBe("rpc_error");
    expect(result.sqlState).toBe("P0256");
  });

  it("is wired to the field that carries it, not to the generic bucket", () => {
    const source = readFileSync("hooks/group/use-group-expenses.ts", "utf8");
    // The old line was `isArchivedGroupRefusal({ code: result.code })`, which can never be true.
    expect(source).toContain("isArchivedGroupRefusal({ code: result.sqlState })");
    expect(source).not.toContain("isArchivedGroupRefusal({ code: result.code })");
  });
});
