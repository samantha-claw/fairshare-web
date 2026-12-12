// [API] Stage 2B Step 5: the RFC #1 golden vectors, from the app side.
//
// Two things are asserted here:
//   1. lib/money.ts reproduces every case in tests/fixtures/money-vectors.json, so the allocator the
//      server action will use is the one those numbers describe;
//   2. supabase/tests/money_vectors.sql, which asserts the same numbers through the write path, is
//      exactly what the generator produces from the same fixture. The SQL file is generated, so a
//      hand edit would otherwise be invisible; this check runs in `npm test`, which is a CI job.
//
// The drift check shells out to the generator rather than importing it, so what is verified is the
// command a person would run, with the same exit code CI would see.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { allocate, sumMinor } from "@/lib/money";

interface VectorCase {
  name: string;
  currency: string;
  totalMinor: number;
  weights: Record<string, number>;
  expectedMinor: Record<string, number>;
  dbCase: boolean;
}

interface VectorFixture {
  participants: Record<string, string>;
  cases: VectorCase[];
}

const root = fileURLToPath(new URL("..", import.meta.url));
const fixture: VectorFixture = JSON.parse(
  readFileSync(`${root}tests/fixtures/money-vectors.json`, "utf8")
);

describe("lib/money.ts reproduces the golden vectors", () => {
  it.each(fixture.cases.map((testCase) => [testCase.name, testCase] as const))(
    "%s",
    (_name, testCase) => {
      const participants = Object.entries(testCase.weights).map(([key, weight]) => ({
        userId: fixture.participants[key],
        weight,
      }));

      const shares = allocate(testCase.totalMinor, participants);

      const actual = Object.fromEntries(shares.map((share) => [share.userId, share.amountMinor]));
      const expected = Object.fromEntries(
        Object.entries(testCase.expectedMinor).map(([key, minor]) => [fixture.participants[key], minor])
      );

      expect(actual).toEqual(expected);
      expect(sumMinor(shares.map((share) => share.amountMinor))).toBe(testCase.totalMinor);
    }
  );
});

describe("the generated SQL test matches the fixture", () => {
  it("is up to date", () => {
    const run = () => {
      execFileSync(process.execPath, ["scripts/gen-money-vectors.mjs", "--check"], {
        cwd: root,
        stdio: "pipe",
        encoding: "utf8",
      });
    };

    expect(run).not.toThrow();
  });

  it("is generated rather than hand-written", () => {
    const sql = readFileSync(`${root}supabase/tests/money_vectors.sql`, "utf8");
    expect(sql).toContain("GENERATED FILE - do not edit by hand");
    expect(sql).toContain("node scripts/gen-money-vectors.mjs");
  });
});
