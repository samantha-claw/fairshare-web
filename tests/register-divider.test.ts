// #78 — the register screen carried an "OR" divider with nothing under it. Login keeps its own
// divider, because Google sign-in is the alternative beneath it, so these two cases pin both sides.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("#78 the register screen has no divider for a sign-up option that does not exist", () => {
  it("renders no OR divider on register", () => {
    const register = read("app/[locale]/(auth)/register/page.tsx");
    expect(register).not.toContain("common.or");
    expect(register).not.toContain("h-px flex-1 bg-border");
  });

  it("keeps the divider on login, where Google sits under it", () => {
    const login = read("app/[locale]/(auth)/login/page.tsx");
    expect(login).toContain("common.or");
    expect(JSON.parse(read("messages/en.json")).common.or).toBe("OR");
    expect(JSON.parse(read("messages/ar.json")).common.or).toBe("أو");
  });
});
