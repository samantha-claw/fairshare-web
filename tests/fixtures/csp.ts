// CSP matching helpers for the #32 tests.
//
// Not a test file itself - vitest only collects `tests/**/*.test.ts(x)`, and this is the one place
// the matching rules live so the policy tests agree with each other about what "allowed" means.
//
// It implements the part of the CSP host-source grammar these tests need: a scheme that has to
// match, a host that matches exactly or through a `*.` subdomain wildcard, and an optional path
// prefix. Keyword tokens ('self', 'nonce-...', 'unsafe-inline', data:, blob:) are not host sources
// and never match an absolute URL here.
//
// A `*.` wildcard covers subdomains and nothing else. `*.example.org` does not match
// `https://example.org/`: the browser wants the bare domain listed as its own host-source (MDN's
// CSP guide spells the two out separately for exactly this reason). The first version of this
// fixture matched the bare domain too, which meant a policy could pass here while Chrome refused
// the same URL - the failure the #32 avatar tests exist to catch, hidden inside the harness. See
// tests/csp-fixture.test.ts, which pins the rule.

/** One directive's value from a policy string, or undefined when the directive is absent. */
export function directiveValue(policy: string, name: string): string | undefined {
  const found = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.split(" ")[0] === name);

  return found?.slice(name.length).trim();
}

/** The host-sources in a directive value, with the keyword tokens dropped. */
export function hostSources(directive: string | undefined): string[] {
  if (!directive) return [];
  return directive
    .split(/\s+/)
    .filter((token) => token.includes("://"))
    .map((token) => token.trim());
}

function matchesHostSource(url: URL, source: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    return false;
  }

  if (parsed.protocol !== url.protocol) return false;

  const sourceHost = parsed.hostname;
  const wildcard = sourceHost.startsWith("*.");
  const bare = wildcard ? sourceHost.slice(2) : sourceHost;

  // Subdomains only: `*.example.org` does not cover `example.org` itself.
  const hostMatches = wildcard ? url.hostname.endsWith(`.${bare}`) : url.hostname === bare;

  if (!hostMatches) return false;

  // A host-source with no path matches every path; one with a path has to prefix it.
  const sourcePath = parsed.pathname === "/" ? "" : parsed.pathname;
  return sourcePath === "" || url.pathname.startsWith(sourcePath);
}

/** Whether a directive allows this absolute URL through one of its host-sources. */
export function isAllowedBy(directive: string | undefined, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return hostSources(directive).some((source) => matchesHostSource(parsed, source));
}

/** Whether a directive carries any remote origin at all. */
export function hasRemoteOrigin(directive: string | undefined): boolean {
  return hostSources(directive).length > 0;
}
