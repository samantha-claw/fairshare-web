// @vitest-environment node
// #32: the headers that do not change between requests, as next.config.mjs declares them.
//
// The CSP is asserted absent here on purpose. It carries a per-request nonce and is set by
// middleware.ts; a second, static CSP from the config would be merged with it by the browser into a
// policy where neither nonce matches, which breaks every page in a way that looks like a bug in the
// layout rather than in the config.
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config.mjs";

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

async function headerRules(): Promise<HeaderRule[]> {
  const headers = (nextConfig as { headers?: () => Promise<HeaderRule[]> }).headers;
  if (typeof headers !== "function") throw new Error("next.config.mjs declares no headers()");
  return headers();
}

async function headerValue(key: string): Promise<string | undefined> {
  const rules = await headerRules();
  for (const rule of rules) {
    const found = rule.headers.find((header) => header.key.toLowerCase() === key.toLowerCase());
    if (found) return found.value;
  }
  return undefined;
}

describe("#32 next.config.mjs sets the static security headers", () => {
  it("applies them to every path", async () => {
    const rules = await headerRules();

    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule.source).toBe("/(.*)");
  });

  it("sets HSTS with a two-year max-age", async () => {
    const hsts = await headerValue("Strict-Transport-Security");

    expect(hsts).toContain("max-age=63072000");
    expect(hsts).toContain("includeSubDomains");
    // Preloading is a commitment the owner submits to the browser list, not something a header in
    // this repo should claim on their behalf.
    expect(hsts).not.toContain("preload");
  });

  it("sets nosniff, a referrer policy, frame denial and a permissions policy", async () => {
    expect(await headerValue("X-Content-Type-Options")).toBe("nosniff");
    // Invite tokens travel in the URL, so the referrer has to stop at the origin.
    expect(await headerValue("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(await headerValue("X-Frame-Options")).toBe("DENY");

    const permissions = await headerValue("Permissions-Policy");
    // The QR scanner needs the camera for this origin; nothing else is used.
    expect(permissions).toContain("camera=(self)");
    expect(permissions).toContain("microphone=()");
    expect(permissions).toContain("geolocation=()");
  });

  it("leaves the Content-Security-Policy to the middleware", async () => {
    expect(await headerValue("Content-Security-Policy")).toBeUndefined();
  });
});
