// @vitest-environment node
// #31: the middleware carried an in-memory rate limiter for /login, /register and
// /forgot-password. It never saw an auth attempt (sign-in goes from the browser straight to
// Supabase), it counted per serverless instance rather than per user, and it kept a map entry for
// every IP it had ever seen. What has to stay is the locale routing this file exists for.
//
// This is a source assertion rather than a runtime one on purpose: importing middleware.ts pulls
// next-intl's ESM build, which imports "next/server" without the extension and does not resolve
// under the current vitest config. So this holds the shape - limiter gone, intl middleware still
// constructed and still returned - and the CI build check covers that the route still compiles.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SOURCE = fs.readFileSync(path.join(process.cwd(), "middleware.ts"), "utf8");

describe("#31 the middleware is locale routing only", () => {
  it("carries no in-memory rate limiter", () => {
    expect(SOURCE).not.toMatch(/rateLimitStore|RATE_LIMIT_MAX|isRateLimited/);
    expect(SOURCE).not.toContain("429");
    expect(SOURCE).not.toContain("Retry-After");
    expect(SOURCE).not.toContain("x-forwarded-for");
  });

  it("still builds and returns the next-intl middleware", () => {
    expect(SOURCE).toContain("createMiddleware(routing)");
    // #32 wraps this call to attach the CSP and the nonce to its response. What #31 protects is that
    // the intl middleware is still what serves an ordinary request, so its response is captured once
    // and that same response is what goes back.
    expect(SOURCE).toContain("const intlResponse = intlMiddleware(request)");
    expect(SOURCE).toMatch(/return setResponseSecurityHeaders\(intlResponse, nonce, policy\)/);
    expect(SOURCE.match(/intlMiddleware\(request\)/g) ?? []).toHaveLength(1);
  });

  it("hands the intl response's locale to the #460 rewrite", () => {
    // #460's Arabic defect: the rewrite replaced the intl response and with it the request-header
    // overrides that name the locale, so /ar rendered the card in English. This pins the wiring; the
    // copy itself is exercised against real NextResponse objects in
    // tests/group-404-locale-carry.test.ts, so deleting either loop fails there and deleting this
    // call fails here.
    expect(SOURCE).toContain("carryLocaleOnto(rewrite, intlResponse)");
    expect(SOURCE).toContain('from "./lib/middleware-locale-carry"');
  });

  it("builds no response of its own except the #460 404 rewrite", () => {
    // #460 added one deliberate exception: a malformed group id is answered before the route
    // renders, because on Next 14 notFound() inside [locale] still answers 200. This pins the
    // exception to that one branch, so a second response cannot appear in this file unnoticed.
    const rewrites = SOURCE.match(/NextResponse\.\w+/g) ?? [];
    expect(rewrites).toEqual(["NextResponse.rewrite"]);
    const branch = SOURCE.slice(SOURCE.indexOf("malformedGroupPath("), SOURCE.indexOf("return setResponseSecurityHeaders(intlResponse"));
    expect(branch).toContain("NextResponse.rewrite");
    expect(branch).toContain("status: 404");
  });

  it("still matches the app's pages and keeps static assets out", () => {
    expect(SOURCE).toContain("export const config");
    expect(SOURCE).toContain("_next/static");
  });
});
