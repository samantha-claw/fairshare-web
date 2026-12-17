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
    // the response is still the intl middleware's, so this asserts the call is what is returned and
    // that no second response is built in this file.
    expect(SOURCE).toMatch(/return [^\n]*intlMiddleware\(request\)/);
    expect(SOURCE.match(/NextResponse\./g) ?? []).toHaveLength(0);
  });

  it("still matches the app's pages and keeps static assets out", () => {
    expect(SOURCE).toContain("export const config");
    expect(SOURCE).toContain("_next/static");
  });
});
