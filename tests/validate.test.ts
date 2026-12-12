import { describe, expect, it } from "vitest";
import { z } from "zod";

import { validate } from "@/lib/validate";
import { expenseSchema } from "@/lib/validations";

const signup = z.object({
  name: z.string().min(3, "too short"),
  age: z.number().int(),
});

describe("validate", () => {
  it("returns the parsed data when the input is valid", () => {
    const result = validate(signup, { name: "Sara", age: 30 });

    expect(result).toEqual({ success: true, data: { name: "Sara", age: 30 } });
  });

  it("returns a flat error map keyed by field name", () => {
    const result = validate(signup, { name: "Sa", age: "thirty" });

    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.errors.name).toBe("too short");
    expect(result.errors.age).toBeDefined();
  });

  it("keeps only the first message per field", () => {
    const result = validate(signup, { name: "", age: 1.5 });

    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(Object.keys(result.errors).sort()).toEqual(["age", "name"]);
    expect(result.errors.name).toBe("too short");
  });

  it("keys a root-level failure as general", () => {
    const result = validate(z.string().min(1, "required"), "");

    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.errors.general).toBe("required");
  });

  it("joins nested paths with dots", () => {
    const nested = z.object({ user: z.object({ name: z.string().min(3, "too short") }) });
    const result = validate(nested, { user: { name: "Sa" } });

    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected failure");
    expect(result.errors["user.name"]).toBe("too short");
  });
});

describe("expenseSchema percentage splits", () => {
  const base = {
    name: "Dinner",
    amount: 10,
    paid_by: "b4000000-0000-4000-8000-000000000001",
    split_type: "percentage" as const,
    category: "food",
  };

  const split = (user: number, amount: number, percentage: number) => ({
    user_id: `b4000000-0000-4000-8000-00000000000${user}`,
    amount,
    percentage,
  });

  it("accepts 50/50 on 10.00", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 5, 50), split(2, 5, 50)],
    });

    expect(result.success).toBe(true);
  });

  it("accepts 100% on one person", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 10, 100)],
    });

    expect(result.success).toBe(true);
  });

  it("accepts 33.33/66.67", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 3.33, 33.33), split(2, 6.67, 66.67)],
    });

    expect(result.success).toBe(true);
  });

  it("accepts a largest-remainder split that differs from the exact proportion by a cent", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 3.34, 33.4), split(2, 3.33, 33.3), split(3, 3.33, 33.3)],
    });

    expect(result.success).toBe(true);
  });

  it("rejects an amount that disagrees with its percentage", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 8, 50), split(2, 2, 50)],
    });

    expect(result.success).toBe(false);
  });

  it("rejects percentages that do not total 100", () => {
    const result = validate(expenseSchema, {
      ...base,
      splits: [split(1, 3.33, 33.33), split(2, 3.33, 33.33), split(3, 3.33, 33.33)],
    });

    expect(result.success).toBe(false);
  });
});
