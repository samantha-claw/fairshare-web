// #162 — the checker behind `npm run test:wire`. The script itself needs a running server; these
// cases pin the decisions it makes about a response, which is where a wrong assertion would hide.
import { describe, expect, it } from "vitest";
import { CHECKS } from "../scripts/wire-status.mjs";

type ResponseLike = { status: number; headers: { get: (name: string) => string | null } };
const response = (status: number, location?: string): ResponseLike => ({
  status,
  headers: { get: (name: string) => (name.toLowerCase() === "location" ? location ?? null : null) },
});

// The script's own predicate, re-exported for the test: it is the only part that can be wrong
// without a server, so it is the part worth pinning.
const { firstFailure } = await import("../scripts/wire-status.mjs");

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
