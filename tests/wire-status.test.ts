// #162 — the checker behind `npm run test:wire`. The script itself needs a running server; these
// cases pin the decisions it makes about a response, which is where a wrong assertion would hide.
// #180 adds the script's own robustness: the port it resolves, and the timeout on every request.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKS, portFor } from "../scripts/wire-status.mjs";


type ResponseLike = { status: number; headers: { get: (name: string) => string | null } };
const response = (status: number, location?: string): ResponseLike => ({
  status,
  headers: { get: (name: string) => (name.toLowerCase() === "location" ? location ?? null : null) },
});

// The script's own predicate, re-exported for the test: it is the only part that can be wrong
// without a server, so it is the part worth pinning.
const { firstFailure } = await import("../scripts/wire-status.mjs");
const scriptSource = readFileSync(resolve(process.cwd(), "scripts/wire-status.mjs"), "utf8");

const arabicMiss = CHECKS.find((check: { path: string }) => check.path === "/ar/this-page-does-not-exist")!;
const pathlessMiss = CHECKS.find((check: { path: string }) => check.path === "/nope")!;

describe("#162 the wire-status checker", () => {
  it("accepts the response it is looking for", () => {
    expect(firstFailure(arabicMiss, response(404), '<html lang="ar" dir="rtl">')).toBeNull();
    expect(firstFailure(pathlessMiss, response(307, "/en/nope"), "")).toBeNull();
  });

  it("fails a soft 200 where a 404 is required", () => {
    expect(firstFailure(arabicMiss, response(200), '<html lang="ar" dir="rtl">')).toContain("expected status 404");
  });

  it("fails a 404 that lost its locale or direction", () => {
    const failure = firstFailure(arabicMiss, response(404), '<html lang="en" dir="ltr">');
    expect(failure).toContain("response body does not contain");
    expect(failure).toContain("rtl");
  });

  it("fails a redirect that goes to the wrong locale", () => {
    expect(firstFailure(pathlessMiss, response(307, "/ar/nope"), "")).toContain("/en/nope");
    expect(firstFailure(pathlessMiss, response(307), "")).toContain("no location");
  });

  it("fails a pathless miss that answers instead of redirecting", () => {
    expect(firstFailure(pathlessMiss, response(200), "")).toContain("expected status 307 or 308");
  });
});

describe("#180 the script's own robustness", () => {
  it("resolves the port a base URL actually points at", () => {
    expect(portFor("http://127.0.0.1:3113")).toBe("3113");
    // The bug: `new URL(base).port` is empty here, so `--start` used to spawn `next start --port `.
    expect(portFor("http://127.0.0.1")).toBe("80");
    expect(portFor("https://fairshare.invalid")).toBe("443");
    expect(portFor("http://[::1]:3000")).toBe("3000");
  });

  it("gives every request a timeout", () => {
    const fetches = scriptSource.match(/await fetch\(/g) ?? [];
    const signals = scriptSource.match(/signal: AbortSignal\.timeout\(/g) ?? [];
    expect(fetches.length).toBeGreaterThan(0);
    expect(signals.length).toBe(fetches.length);
  });

  it("kills a spawned server on a signal as well as on the normal path", () => {
    expect(scriptSource).toContain('process.on("SIGINT"');
    expect(scriptSource).toContain('process.on("SIGTERM"');
    expect(scriptSource).toContain("stopServer()");
  });
});
