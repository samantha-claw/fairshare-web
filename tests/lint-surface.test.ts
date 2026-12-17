// #151: CI ran `next lint`, which lints `app`, `components` and `lib` only. `hooks/` and `i18n/` were
// never linted, so a directory full of React hooks reported green whatever was in it. This asserts the
// surface rather than the warnings: the warnings move as the code changes, the surface is the bug.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

describe("#151 the lint script covers every directory with code in it", () => {
  it("lints hooks and i18n, not only app, components and lib", () => {
    const lint = pkg.scripts.lint;
    for (const dir of ["app", "components", "lib", "hooks", "i18n"]) {
      expect(lint).toContain(`--dir ${dir}`);
    }
  });

  it("is what CI runs, so the surface cannot be widened in one place and not the other", () => {
    const workflow = fs.readFileSync(path.join(process.cwd(), ".github/workflows/ci.yml"), "utf8");
    expect(workflow).toContain("npm run lint");
  });

  it("enforces zero warnings in the directories that were never linted (#312)", () => {
    // A surface that reports warnings nobody fails on is half the fix: these two directories were
    // unlinted for long enough to collect 28 warnings, and they collected them because nothing failed.
    const hooks = pkg.scripts["lint:hooks"];
    expect(hooks).toContain("--max-warnings 0");
    expect(hooks).toContain("hooks");
    expect(hooks).toContain("i18n");
    // And the script CI runs has to reach it, or the enforcement is a script nobody calls.
    expect(pkg.scripts.lint).toContain("npm run lint:hooks");
  });

  it("has something to lint in the directories it just added", () => {
    // Without this the two assertions above would pass on a repo where `hooks/` had been renamed or
    // emptied, which is the shape of a guard that stops guarding.
    for (const dir of ["hooks", "i18n"]) {
      const entries = fs.readdirSync(path.join(process.cwd(), dir), { recursive: true }) as string[];
      expect(entries.some((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"))).toBe(true);
    }
  });
});
