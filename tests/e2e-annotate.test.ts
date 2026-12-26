// #682: the annotation script is what turns a red E2E run into something readable on the run page,
// so it is tested against Playwright's real output rather than trusted because it looks right.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(process.cwd(), "scripts/e2e-annotate.mjs");

function annotate(log: string, status: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "e2e-annotate-")), "playwright.log");
  writeFileSync(path, log);
  return execFileSync(process.execPath, [SCRIPT, path, status], { encoding: "utf8" });
}

// Captured from Playwright 1.66's list reporter: one failing expect and one passing test.
const ONE_FAILURE = `
Running 2 tests using 1 worker

  ✘  1 activity.spec.ts:3:1 › activity page shows the first row (2.1s)
  ✓  2 activity.spec.ts:8:1 › login form is reachable (97ms)


  1) activity.spec.ts:3:1 › activity page shows the first row ──────────────────────────────────────

    Error: expect(locator).toBeVisible() failed

    Locator: getByText('First expense')
    Expected: visible
    Timeout: 1500ms
    Error: element(s) not found

    Call log:
      - Expect "toBeVisible" getByText('First expense') with timeout 1500ms

    Error Context: test-results/activity-activity-page-shows-the-first-row/error-context.md

  1 failed
    activity.spec.ts:3:1 › activity page shows the first row ───────────────────────────────────────
  1 passed (3.1s)
`;

const TWO_FAILURES = `
  1) a.spec.ts:3:1 › first ──────────────────────────────

    Error: expect(locator).toBeVisible() failed

    Locator: getByText('one')
  2) b.spec.ts:9:5 › second ─────────────────────────────

    Test timeout of 800ms exceeded.

    Error: page.waitForTimeout: Test timeout of 800ms exceeded.
`;

describe("#682 the E2E annotation script", () => {
  it("names the file, line and message of the failing test", () => {
    const out = annotate(ONE_FAILURE, "1");
    expect(out.trim().split("\n")).toHaveLength(1);
    expect(out).toContain("::error file=activity.spec.ts,line=3,title=activity page shows the first row::");
    expect(out).toContain("Error: expect(locator).toBeVisible() failed%0ALocator: getByText('First expense')");
    // The artifact path is uploaded and linked, not the reason the test failed.
    expect(out).not.toContain("Error Context");
  });

  it("prints nothing when the run passed", () => {
    expect(annotate(ONE_FAILURE, "0")).toBe("");
    expect(annotate("Running 2 tests using 1 worker\n  2 passed (3.1s)\n", "0")).toBe("");
  });

  it("says something useful when the run died without naming a test", () => {
    const out = annotate("Error: browserType.launch: Executable doesn't exist\n", "1");
    expect(out).toContain("::error title=E2E ran no test::");
    expect(out).toContain("Executable doesn't exist");
  });

  it("emits one annotation per failure, capped at the ten GitHub shows", () => {
    expect(annotate(TWO_FAILURES, "1").trim().split("\n")).toHaveLength(2);

    const many = Array.from({ length: 12 }, (_, i) => `  ${i + 1}) t.spec.ts:${i + 2}:1 › case ${i + 1} ────\n\n    Error: nope ${i + 1}\n`).join("");
    const lines = annotate(many, "1").trim().split("\n");
    expect(lines.filter((l) => l.startsWith("::error"))).toHaveLength(10);
    expect(lines.at(-1)).toContain("::warning::12 tests failed");
  });

  it("never fails the step, whatever it is given", () => {
    expect(() => annotate("", "1")).not.toThrow();
    expect(annotate("", "1")).toContain("::error title=E2E ran no test::");
  });
});
