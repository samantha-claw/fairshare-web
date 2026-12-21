// @vitest-environment node
// #337: the CSP matcher itself, which every other CSP test trusts.
//
// The policy tests ask `isAllowedBy` whether a URL gets through, and pass or fail on the answer. So
// when the matcher is more generous than the browser, the tests agree with each other and disagree
// with Chrome: a policy can clear the suite and still blank an avatar in a real page. That is not
// hypothetical - the first version of this fixture let `*.example.org` match `example.org`, and the
// browser does not.
//
// This file pins the matching rules on their own, with the negative cases first, so a future edit to
// the fixture has to argue with a test that is about the matcher rather than about the policy.
import { describe, expect, it } from "vitest";
import { directiveValue, hasRemoteOrigin, hostSources, isAllowedBy } from "./fixtures/csp";

const WILDCARD = "img-src 'self' https://*.example.org";
const EXACT = "img-src 'self' https://example.org";

describe("#337 a `*.` host-source covers subdomains and nothing else", () => {
  it("allows a subdomain, at any depth", () => {
    expect(isAllowedBy(WILDCARD, "https://cdn.example.org/logo.png")).toBe(true);
    expect(isAllowedBy(WILDCARD, "https://a.b.c.example.org/logo.png")).toBe(true);
  });

  it("refuses the bare domain, which the browser also refuses", () => {
    // The bug this file exists for. `*.example.org` is not `example.org`: a policy that wants both
    // has to list both, and the fixture must not paper over the difference.
    expect(isAllowedBy(WILDCARD, "https://example.org/logo.png")).toBe(false);
  });

  it("refuses a host that merely ends in the same letters", () => {
    expect(isAllowedBy(WILDCARD, "https://notexample.org/logo.png")).toBe(false);
    expect(isAllowedBy(WILDCARD, "https://example.org.evil.example/logo.png")).toBe(false);
  });

  it("refuses a subdomain over a scheme the source does not name", () => {
    expect(isAllowedBy(WILDCARD, "http://cdn.example.org/logo.png")).toBe(false);
  });
});

describe("#337 an exact host-source covers that host only", () => {
  it("allows the host it names", () => {
    expect(isAllowedBy(EXACT, "https://example.org/logo.png")).toBe(true);
  });

  it("refuses a subdomain, which has to be listed separately", () => {
    expect(isAllowedBy(EXACT, "https://cdn.example.org/logo.png")).toBe(false);
  });
});

describe("#337 a host-source with a path has to prefix the request path", () => {
  it("allows a path under the prefix and refuses one outside it", () => {
    const scoped = "img-src https://example.org/assets/";
    expect(isAllowedBy(scoped, "https://example.org/assets/logo.png")).toBe(true);
    expect(isAllowedBy(scoped, "https://example.org/other/logo.png")).toBe(false);
  });

  it("matches every path when the source names none", () => {
    expect(isAllowedBy(EXACT, "https://example.org/anything/at/all.png")).toBe(true);
  });
});

describe("#337 the helpers around the matcher", () => {
  it("drops keyword tokens and keeps host-sources", () => {
    expect(hostSources("'self' 'nonce-abc' https://example.org data: blob:")).toEqual([
      "https://example.org",
    ]);
  });

  it("reads a directive by name and reports an absent one as undefined", () => {
    expect(directiveValue(WILDCARD, "img-src")).toBe("'self' https://*.example.org");
    expect(directiveValue(WILDCARD, "script-src")).toBeUndefined();
  });

  it("counts a wildcard host-source as a remote origin, and keywords as none", () => {
    expect(hasRemoteOrigin("'self' https://*.example.org")).toBe(true);
    expect(hasRemoteOrigin("'self'")).toBe(false);
    expect(hasRemoteOrigin(undefined)).toBe(false);
  });

  it("refuses a source or a URL that is not a URL", () => {
    expect(isAllowedBy("img-src not-a-url", "https://example.org/logo.png")).toBe(false);
    expect(isAllowedBy(EXACT, "not-a-url")).toBe(false);
  });
});
