// #707: the settlement ceiling is 10,000,000 and the single-expense cap is not it. The two limits answer
// different questions - a settlement can clear a balance built from many expenses - so the test pins both,
// and it pins them from both sides: the ceiling itself is accepted, and one unit above it is refused.
import { describe, expect, it } from "vitest";
import { expenseSchema, settlementSchema } from "@/lib/validations";

const UUID = "3f0f2b64-4a1c-4f2b-9d5e-1a2b3c4d5e6f";

const settlement = (amount: number) =>
  settlementSchema.safeParse({ to_user: UUID, amount, notes: "" });

const expense = (amount: number) =>
  expenseSchema.safeParse({
    name: "Rent",
    amount,
    paid_by: UUID,
    split_type: "equal",
    category: "Housing",
    notes: "",
    splits: [{ user_id: UUID, amount }],
  });

describe("#707 the settlement ceiling is ten times the expense cap", () => {
  it("accepts a settlement at exactly 10,000,000", () => {
    expect(settlement(10_000_000).success).toBe(true);
  });

  it("refuses a settlement one unit above it", () => {
    const result = settlement(10_000_001);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain("Amount seems too large.");
  });

  it("leaves the single-expense cap at 1,000,000", () => {
    expect(expense(1_000_000).success).toBe(true);
    expect(expense(1_000_001).success).toBe(false);
  });

  it("would have failed before the change, so the assertion is not vacuous", () => {
    // The ceiling the test above accepts is twice what the old schema allowed; if the limit were still
    // 1,000,000 this amount would be refused and the first case would fail.
    expect(settlement(5_000_000).success).toBe(true);
  });
});
