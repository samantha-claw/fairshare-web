// @vitest-environment node
// #32: what the Content Security Policy has to say, and why each entry is there.
//
// The policy is the part of #32 that can silently break the app: a missing connect-src entry kills
// realtime, a missing img-src entry blanks avatars and group covers, and a missing nonce blocks the
// inline theme script, which is the one that has to run before first paint.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildContentSecurityPolicy,
  generateNonce,
  supabaseOrigins,
} from "@/lib/security-headers";
import { directiveValue, hasRemoteOrigin, isAllowedBy } from "./fixtures/csp";
import { httpsHosts } from "./fixtures/source-scan";

const NONCE = "dGVzdC1ub25jZS0xMjM0";
const SUPABASE = "https://abcdefghijklmnop.supabase.co";

function policy(overrides: Partial<Parameters<typeof buildContentSecurityPolicy>[0]> = {}) {
  return buildContentSecurityPolicy({ nonce: NONCE, supabaseUrl: SUPABASE, ...overrides });
}

/** One directive's value, or undefined when the directive is absent. */
function directive(source: string, name: string): string | undefined {
  const found = source
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.split(" ")[0] === name);
  return found?.slice(name.length).trim();
}

describe("#32 the CSP allows scripts by nonce and not by 'unsafe-inline'", () => {
  it("puts the nonce in script-src and refuses inline scripts", () => {
    const scriptSrc = directive(policy(), "script-src");

    expect(scriptSrc).toContain(`'nonce-${NONCE}'`);
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  it("allows eval only in development, where HMR needs it", () => {
    expect(directive(policy(), "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(policy({ isDev: true }), "script-src")).toContain("'unsafe-eval'");
  });

  it("gives every nonce its own value", () => {
    const nonces = new Set(Array.from({ length: 50 }, () => generateNonce()));

    expect(nonces.size).toBe(50);
    // 16 bytes, base64: 24 characters, no padding characters that would break the CSP token.
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe("#32 the CSP reaches Supabase over https and wss", () => {
  it("allows the project host and its realtime socket", () => {
    const connectSrc = directive(policy(), "connect-src");

    expect(connectSrc).toContain("'self'");
    expect(connectSrc).toContain(SUPABASE);
    // Realtime is a websocket to the same host. Without this the live updates stop silently.
    expect(connectSrc).toContain("wss://abcdefghijklmnop.supabase.co");
  });

  it("derives both origins from the project URL, whatever its shape", () => {
    expect(supabaseOrigins(SUPABASE)).toEqual({
      http: SUPABASE,
      ws: "wss://abcdefghijklmnop.supabase.co",
    });
    // A trailing slash and a path still resolve to the origin.
    expect(supabaseOrigins(`${SUPABASE}/`).http).toBe(SUPABASE);
    // A local Supabase for development is http, so the socket is ws rather than wss.
    expect(supabaseOrigins("http://127.0.0.1:54321")).toEqual({
      http: "http://127.0.0.1:54321",
      ws: "ws://127.0.0.1:54321",
    });
  });

  it("keeps a usable policy when the project URL is missing", () => {
    const source = policy({ supabaseUrl: undefined });

    expect(source).not.toContain("undefined");
    expect(source).not.toContain("null");
    expect(directive(source, "default-src")).toBe("'self'");
  });

  it("reaches the dev server's own socket in development", () => {
    expect(directive(policy({ isDev: true }), "connect-src")).toContain("ws://localhost:*");
  });
});

describe("#32 the CSP keeps the app's images, fonts and framing rules", () => {
  it("serves avatars and group covers from the hosts the app actually uses", () => {
    const imgSrc = directive(policy(), "img-src");

    // Avatars come from the public Supabase bucket through getPublicUrl().
    expect(imgSrc).toContain(SUPABASE);
    // blob: is the local preview before upload; data: is an inline fallback.
    expect(imgSrc).toContain("blob:");
    expect(imgSrc).toContain("data:");
    // Group covers and fallback avatars are remote images, not Supabase objects.
    expect(imgSrc).toContain("https://images.unsplash.com");
    expect(imgSrc).toContain("https://api.dicebear.com");
  });

  it("allows the Material Icons stylesheet and the files it pulls in", () => {
    expect(directive(policy(), "style-src")).toContain("https://fonts.googleapis.com");
    expect(directive(policy(), "font-src")).toContain("https://fonts.gstatic.com");
    // Next inlines the critical CSS and the app sets inline styles, so style-src has to carry this.
    expect(directive(policy(), "style-src")).toContain("'unsafe-inline'");
  });

  it("refuses framing, objects, plugin content and cross-origin form posts", () => {
    const source = policy();

    expect(directive(source, "frame-ancestors")).toBe("'none'");
    expect(directive(source, "object-src")).toBe("'none'");
    expect(directive(source, "base-uri")).toBe("'self'");
    expect(directive(source, "form-action")).toBe("'self'");
    expect(directive(source, "default-src")).toBe("'self'");
  });

  it("allows the PWA's own manifest and worker", () => {
    expect(directive(policy(), "manifest-src")).toBe("'self'");
    expect(directive(policy(), "worker-src")).toBe("'self'");
  });
});

describe("#32 every remote origin in the source is allowed by the directive that needs it", () => {
  // The guard that bites: add a remote image, stylesheet or font on a new host and this fails until
  // the host is classified below and allowed by that directive in lib/security-headers.ts.
  const SCANNED_DIRS = ["app", "components", "hooks", "lib", "providers", "contexts"];
  const IGNORED_HOSTS = new Set<string>([
    // Nothing ignored today. Add a host here only for a URL that is not fetched or rendered, such
    // as one in a comment, and say why next to it.
  ]);

  // Which directive has to carry each host, from what the code does with it (#337). A host is not
  // "allowed" because some directive allows it: the browser consults the one directive that governs
  // the request, so a font host that appears only in img-src is a broken page, not a covered host.
  // The union of the three carriers used to be checked here, which could not tell the difference.
  const HOST_DIRECTIVE: Record<string, string[]> = {
    // Group cover art, rendered in <img src> in groups-bento-grid.tsx.
    "images.unsplash.com": ["img-src"],
    // Fallback avatars, rendered in <img src> in friend-card.tsx and friends/add/page.tsx.
    "api.dicebear.com": ["img-src"],
    // The Material Icons stylesheet linked in app/layout.tsx.
    "fonts.googleapis.com": ["style-src"],
    // The font files that stylesheet pulls in.
    "fonts.gstatic.com": ["font-src"],
  };
  const REMOTE_CARRIERS = ["img-src", "style-src", "font-src"];

  function sourceFiles(dir: string): string[] {
    const full = path.join(process.cwd(), dir);
    if (!fs.existsSync(full)) return [];
    return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
      const relative = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(relative);
      return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [relative] : [];
    });
  }

  it("lists every https host the app code mentions", () => {
    const hosts = new Set<string>();
    for (const file of SCANNED_DIRS.flatMap(sourceFiles)) {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      // Comments are stripped rather than skipped by line prefix (#337): a URL in a trailing comment
      // is not a host the app uses, and a URL inside a multi-line string is, even when its line
      // starts with `//`. tests/source-scan.test.ts pins both directions.
      for (const host of httpsHosts(source)) hosts.add(host);
    }

    const source = policy();

    // A host has to be classified before it can be checked. Without this, a host nobody has thought
    // about would pass as long as any of the three directives happened to allow it.
    const unclassified = [...hosts].filter(
      (host) => !IGNORED_HOSTS.has(host) && !HOST_DIRECTIVE[host]
    );
    expect(
      unclassified,
      "classify each host in HOST_DIRECTIVE with the directive that carries it, then allow it there in lib/security-headers.ts"
    ).toEqual([]);

    // Each host has to be allowed by the directive that actually carries it. Matched with the CSP
    // host-source rules rather than a substring of the whole policy.
    const missing = [...hosts]
      .filter((host) => !IGNORED_HOSTS.has(host) && HOST_DIRECTIVE[host])
      .flatMap((host) =>
        HOST_DIRECTIVE[host]
          .filter((name) => !isAllowedBy(directiveValue(source, name), `https://${host}/x`))
          .map((name) => `${host} is used as ${name}, which does not allow it`)
      );
    expect(missing).toEqual([]);

    // And the other way round: a host sitting in a directive that does not use it widens the policy
    // for nothing. This is the check the union of carriers could not make.
    const stray = [...hosts]
      .filter((host) => HOST_DIRECTIVE[host])
      .flatMap((host) =>
        REMOTE_CARRIERS.filter((name) => !HOST_DIRECTIVE[host].includes(name))
          .filter((name) => isAllowedBy(directiveValue(source, name), `https://${host}/x`))
          .map((name) => `${host} is in ${name}, which does not use it`)
      );
    expect(stray).toEqual([]);

    // And the sharp end: nothing the app names may reach script-src, which is where a wrong entry
    // turns a policy into a hole. Its only entries are the nonce, 'self' and (in development) eval.
    const scriptSrc = directiveValue(source, "script-src") ?? "";
    expect(hasRemoteOrigin(scriptSrc)).toBe(false);
    // Sanity check on the scan itself: it has to find the hosts that are there today.
    expect([...hosts]).toEqual(
      expect.arrayContaining(["images.unsplash.com", "api.dicebear.com", "fonts.googleapis.com"])
    );
  });
});
