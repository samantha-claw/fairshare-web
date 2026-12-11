import { describe, expect, it } from "vitest";
import { z } from "zod";

import { validate } from "@/lib/validate";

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
