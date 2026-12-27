// @vitest-environment node
// #32: how the nonce and the policy get from the middleware to the browser and to Next's own
// scripts.
//
// The two setters are exercised against real NextRequest/NextResponse objects, because the whole
// scheme rests on one Next behaviour: a header set on the request before NextResponse.next() is what
// the render sees. The wiring inside middleware.ts itself is asserted from source, for the reason
// tests/middleware-locale-routing-only.test.ts records - importing that file pulls next-intl's ESM
// build, which imports "next/server" without the extension and does not resolve under vitest.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  NONCE_HEADER,
  buildContentSecurityPolicy,
  generateNonce,
  setRequestSecurityHeaders,
  setResponseSecurityHeaders,
} from "@/lib/security-headers";

const NONCE = "dGVzdC1ub25jZS0xMjM0";
const POLICY = buildContentSecurityPolicy({
  nonce: NONCE,
  supabaseUrl: "https://abcdefghijklmnop.supabase.co",
});

describe("#32 the nonce reaches the layout and Next's own scripts", () => {
  it("puts the nonce and the policy on the request", () => {
    const request = new NextRequest("https://app.example/en/dashboard");

    setRequestSecurityHeaders(request, NONCE, POLICY);

    expect(request.headers.get(NONCE_HEADER)).toBe(NONCE);
    expect(request.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("forwards them to the render, which is what Next reads the nonce from", () => {
    const request = new NextRequest("https://app.example/en/dashboard");
    setRequestSecurityHeaders(request, NONCE, POLICY);

    // This is the mechanism next-intl uses to pass a request on: it copies the headers into a new
    // request. NextResponse.next() then carries them to the render as x-middleware-request-*.
    const forwarded = NextResponse.next({ request: { headers: request.headers } });

    expect(forwarded.headers.get("x-middleware-override-headers")).toContain(NONCE_HEADER);
    expect(forwarded.headers.get("x-middleware-override-headers")).toContain(
      "content-security-policy"
    );
    expect(forwarded.headers.get("x-middleware-request-content-security-policy")).toBe(POLICY);
    expect(forwarded.headers.get(`x-middleware-request-${NONCE_HEADER}`)).toBe(NONCE);
  });

  it("puts the same nonce and policy on the response the browser receives", () => {
    const response = new NextResponse("ok");

    setResponseSecurityHeaders(response, NONCE, POLICY);

    expect(response.headers.get("content-security-policy")).toBe(POLICY);
    expect(response.headers.get(NONCE_HEADER)).toBe(NONCE);
  });

  it("gives two requests two different nonces", () => {
    const first = new NextRequest("https://app.example/en/dashboard");
    const second = new NextRequest("https://app.example/en/dashboard");
    const firstNonce = generateNonce();
    const secondNonce = generateNonce();

    setRequestSecurityHeaders(first, firstNonce, buildContentSecurityPolicy({ nonce: firstNonce }));
    setRequestSecurityHeaders(
      second,
      secondNonce,
      buildContentSecurityPolicy({ nonce: secondNonce })
    );

    expect(first.headers.get(NONCE_HEADER)).not.toBe(second.headers.get(NONCE_HEADER));
  });
});

describe("#32 the middleware wires the nonce in the order that works", () => {
  const MIDDLEWARE = fs.readFileSync(path.join(process.cwd(), "middleware.ts"), "utf8");
  const LAYOUT = fs.readFileSync(path.join(process.cwd(), "app/layout.tsx"), "utf8");

  it("generates the nonce per request rather than once per server", () => {
    const body = MIDDLEWARE.slice(MIDDLEWARE.indexOf("export async function middleware"));

    expect(body).toContain("generateNonce()");
    // A nonce created at module scope would be the same value for every visitor.
    expect(MIDDLEWARE.slice(0, MIDDLEWARE.indexOf("export async function middleware"))).not.toContain(
      "generateNonce()"
    );
  });

  it("sets the request headers before the intl middleware copies them", () => {
    const setIndex = MIDDLEWARE.indexOf("setRequestSecurityHeaders(request");
    const intlIndex = MIDDLEWARE.indexOf("intlMiddleware(request)");

    expect(setIndex).toBeGreaterThan(-1);
    expect(intlIndex).toBeGreaterThan(-1);
    // The intl middleware copies this request's headers into the request it forwards, so a nonce
    // set afterwards never reaches the layout or Next's scripts.
    expect(setIndex).toBeLessThan(intlIndex);
  });

  it("still returns the intl middleware's response, with the headers on it", () => {
    expect(MIDDLEWARE).toContain("return setResponseSecurityHeaders(intlResponse, nonce, policy)");
    expect(MIDDLEWARE).toContain("buildContentSecurityPolicy({");
    // The policy has to see the real project URL, and development needs the dev branches.
    expect(MIDDLEWARE).toContain("process.env.NEXT_PUBLIC_SUPABASE_URL");
    expect(MIDDLEWARE).toContain("process.env.NODE_ENV");
  });

  it("puts the same headers on the #460 404 rewrite", () => {
    // A 404 page is still a page: it renders the layout's inline scripts, so a rewrite that skipped
    // the nonce would be served a CSP that blocks them.
    const rewrite = MIDDLEWARE.slice(MIDDLEWARE.indexOf("NextResponse.rewrite"));

    expect(rewrite).toContain("setResponseSecurityHeaders(");
    expect(rewrite).toContain("markGroupNotFound(carryLocaleOnto(rewrite, intlResponse))");
  });

  it("gives every inline script, and the generated style rule, the nonce", () => {
    const scripts = LAYOUT.match(/<script/g) ?? [];
    const styles = LAYOUT.match(/<style/g) ?? [];
    const nonces = LAYOUT.match(/nonce=\{nonce\}/g) ?? [];

    // Three inline scripts today: the theme bootstrap, the PWA install prompt, and the money-visibility
    // preference (#282), which has to land before first paint or a stored "hidden" shows the balances
    // for a frame. One style element: the hiding rule, built in `lib/money-visibility.ts` from the same
    // attribute name that script sets. An element added without a nonce is blocked by the browser with
    // no error anyone will notice, so the count is what this asserts rather than the presence of one.
    expect(scripts.length).toBe(3);
    expect(styles.length).toBe(1);
    expect(nonces.length).toBe(scripts.length + styles.length);
  });

  it("reads the nonce through the shared header name", () => {
    expect(LAYOUT).toContain('from "@/lib/security-headers"');
    expect(LAYOUT).toContain(`headers().get(NONCE_HEADER)`);
    expect(MIDDLEWARE).toContain('from "./lib/security-headers"');
  });
});
