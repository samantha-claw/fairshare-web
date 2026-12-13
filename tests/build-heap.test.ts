import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildNodeOptions } from "../scripts/build.mjs";

// A local `next build` peaks at about 1.07 GB while Node's default old-space on a ~2 GB machine is
// about 1 GB, so the build died there. The build script raises the heap and then hands the build its
// arguments and its exit code.
//
// The helper tests pin the flag. The spawn tests pin the part CI depends on: that the arguments reach
// the build and that a failed build fails the wrapper, because a wrapper that swallowed a non-zero exit
// would turn a red build green and nothing else in the suite would notice.

const heapFlag = (options: string) => options.match(/--max-old-space-size=(\d+)/)?.[1];
const scriptPath = fileURLToPath(new URL("../scripts/build.mjs", import.meta.url));

const dirs: string[] = [];

/** A stand-in for `next`, so the wrapper can be exercised without a real build. */
function standIn(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "build-heap-"));
  dirs.push(dir);
  const file = join(dir, "next-stand-in.mjs");
  writeFileSync(file, body);
  return file;
}

const RECORD_ARGV_AND_EXIT = `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.STAND_IN_ARGV_FILE, JSON.stringify(process.argv.slice(2)));
process.exit(Number(process.env.STAND_IN_EXIT ?? "0"));
`;

const DIE_BY_SIGNAL = `
process.kill(process.pid, "SIGTERM");
`;

function runWrapper(env: Record<string, string>) {
  // Hermetic on purpose: an inherited NODE_OPTIONS that already carries a heap flag makes the helper
  // return early, which is correct behaviour but would skip the validation these tests are checking.
  // Whoever runs the suite with a heap flag set is exactly who this script exists for, so the tests
  // must not depend on their environment.
  const base = { ...process.env };
  delete base.NODE_OPTIONS;

  return spawnSync(process.execPath, [scriptPath, "--no-lint", "--debug"], {
    env: { ...base, ...env },
    encoding: "utf8",
  });
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("build heap options", () => {
  it("raises the heap above the default old-space, without going far past physical memory", () => {
    expect(heapFlag(buildNodeOptions({}))).toBe("2048");
  });

  it("takes a size from BUILD_HEAP_MB", () => {
    expect(heapFlag(buildNodeOptions({ BUILD_HEAP_MB: "6144" }))).toBe("6144");
  });

  it("keeps other NODE_OPTIONS and adds the heap flag to them", () => {
    const options = buildNodeOptions({ NODE_OPTIONS: "--enable-source-maps" });
    expect(options).toContain("--enable-source-maps");
    expect(heapFlag(options)).toBe("2048");
  });

  it("does not overwrite a heap size the caller already set", () => {
    const options = buildNodeOptions({ NODE_OPTIONS: "--max-old-space-size=2048" });
    expect(options).toBe("--max-old-space-size=2048");
    expect(options.match(/--max-old-space-size/g)).toHaveLength(1);
  });

  it("ignores an empty BUILD_HEAP_MB rather than passing an empty flag", () => {
    expect(heapFlag(buildNodeOptions({ BUILD_HEAP_MB: "  " }))).toBe("2048");
  });

  it("refuses a BUILD_HEAP_MB that is not a number, in its own words", () => {
    expect(() => buildNodeOptions({ BUILD_HEAP_MB: "lots" })).toThrow(/BUILD_HEAP_MB/);
    expect(() => buildNodeOptions({ BUILD_HEAP_MB: "-1" })).toThrow(/BUILD_HEAP_MB/);
    expect(() => buildNodeOptions({ BUILD_HEAP_MB: "1.5" })).toThrow(/BUILD_HEAP_MB/);
  });
});

describe("build wrapper", () => {
  it("passes the build arguments to next and returns a zero exit", () => {
    const dir = mkdtempSync(join(tmpdir(), "build-heap-argv-"));
    dirs.push(dir);
    const argvFile = join(dir, "argv.json");

    const result = runWrapper({
      BUILD_NEXT_BIN: standIn(RECORD_ARGV_AND_EXIT),
      STAND_IN_ARGV_FILE: argvFile,
      STAND_IN_EXIT: "0",
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(argvFile, "utf8"))).toEqual(["build", "--no-lint", "--debug"]);
  });

  it("returns the build's non-zero exit code", () => {
    const dir = mkdtempSync(join(tmpdir(), "build-heap-exit-"));
    dirs.push(dir);
    const argvFile = join(dir, "argv.json");

    const result = runWrapper({
      BUILD_NEXT_BIN: standIn(RECORD_ARGV_AND_EXIT),
      STAND_IN_ARGV_FILE: argvFile,
      STAND_IN_EXIT: "7",
    });

    // A wrapper that swallowed this would report a failed build as a success to CI and to Vercel.
    expect(result.status).toBe(7);
  });

  it("reports a build killed by a signal as a failure", () => {
    const result = runWrapper({ BUILD_NEXT_BIN: standIn(DIE_BY_SIGNAL) });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("SIGTERM");
  });

  it("fails before starting a build when BUILD_HEAP_MB is not a number", () => {
    const dir = mkdtempSync(join(tmpdir(), "build-heap-bad-"));
    dirs.push(dir);
    const argvFile = join(dir, "argv.json");

    const result = runWrapper({
      BUILD_NEXT_BIN: standIn(RECORD_ARGV_AND_EXIT),
      STAND_IN_ARGV_FILE: argvFile,
      BUILD_HEAP_MB: "lots",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("BUILD_HEAP_MB");
    // The build never started, so the stand-in wrote nothing.
    expect(() => readFileSync(argvFile, "utf8")).toThrow();
  });
});
