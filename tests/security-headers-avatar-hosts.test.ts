// @vitest-environment node
// #32: avatar URLs that arrive from a sign-in provider, which the source scan cannot see.
//
// The first version of the policy listed the three image hosts the app names in its own code, and it
// passed every test it had. It was still wrong: `profiles.avatar_url` is written by
// `handle_new_user()` from the provider's picture, so a profile created through Google carries
// `https://lh3.googleusercontent.com/...`, which `img-src` refused. The image failed silently -
// `components/ui/avatar.tsx` draws initials when the picture does not load - and no source scan can
// find a host that lives in a database column.
//
// So this file tests the other way round: take avatar URLs as a provider actually issues them, and
// assert `img-src` allows each one. It covers the host that was reported and the subdomain family it
// belongs to; it does not try to enumerate every host the column could hold, because it cannot.
import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "@/lib/security-headers";
import { directiveValue, hasRemoteOrigin, isAllowedBy } from "./fixtures/csp";

const POLICY = buildContentSecurityPolicy({
  nonce: "dGVzdC1ub25jZS0xMjM0",
  supabaseUrl: "https://abcdefghijklmnop.supabase.co",
});
const IMG_SRC = directiveValue(POLICY, "img-src");

/**
 * Avatar URLs as the providers issue them, one row per sign-in path, with where the shape comes
 * from. The host is the part that matters; the ids are real-format examples.
 */
const PROVIDER_AVATARS: Array<{ provider: string; url: string; source: string }> = [
  {
    provider: "Google",
    // The shape a Google sign-in stores: the `picture` claim, served from a numbered lh subdomain.
    url: "https://lh3.googleusercontent.com/a/ACg8ocJ1ExampleAvatarId=s96-c",
    source: "reported from a Dev profile created through Google sign-in",
  },
  {
    provider: "Google",
    // Google does not keep every account on lh3: its own People API image-sizing page uses lh4.
    url: "https://lh4.googleusercontent.com/JDjSmaNIR-Px5svzdyVwpGd9B6S8vaCt0sWMxGjpkHOm-u6Q4lmJhVrRwq3oz3",
    source: "https://developers.google.com/people/image-sizing",
  },
];

describe("#32 img-src allows the avatar URLs providers actually issue", () => {
  it.each(PROVIDER_AVATARS)("allows a $provider avatar", ({ url, source }) => {
    expect(IMG_SRC).toBeDefined();
    expect(
      isAllowedBy(IMG_SRC, url),
      `${url} (from ${source}) is refused by img-src: ${IMG_SRC}`
    ).toBe(true);
  });

  it("covers every numbered googleusercontent subdomain, not just the one in the report", () => {
    // Google hands out lh3 through lh6 for the same claim; a policy pinned to lh3 blanks the rest.
    for (const host of ["lh3", "lh4", "lh5", "lh6"]) {
      expect(isAllowedBy(IMG_SRC, `https://${host}.googleusercontent.com/a/example=s96-c`)).toBe(
        true
      );
    }
  });

  it("is not claimed to cover a host nobody has reported, because it cannot", () => {
    // The column takes any https URL (see the note in lib/security-headers.ts), so a provider that is
    // not enabled today would write a host this policy refuses. That is a known gap with an upstream
    // fix - a CHECK on the column or rehosting on the allowed bucket, tracked with [DB] in #33 - and
    // this test exists so the gap is recorded rather than papered over with speculative hosts.
    expect(isAllowedBy(IMG_SRC, "https://avatars.githubusercontent.com/u/583231?v=4")).toBe(false);
  });

  it("still refuses an avatar_url from a host nobody vetted", () => {
    // The negative case, so the matcher cannot pass by allowing everything: `avatar_url` is written
    // from signup metadata, which a crafted client can set to any https URL.
    expect(isAllowedBy(IMG_SRC, "https://tracker.example.net/pixel.png")).toBe(false);
    // Nor a lookalike of an allowed host.
    expect(isAllowedBy(IMG_SRC, "https://googleusercontent.com.evil.example/a.png")).toBe(false);
    // Nor the bare domain: `*.googleusercontent.com` covers the numbered subdomains Google serves
    // avatars from, and the browser does not read the wildcard as covering the parent (#337).
    expect(isAllowedBy(IMG_SRC, "https://googleusercontent.com/a/example.png")).toBe(false);
    // Nor the same host over plain http, which the policy only allows over https.
    expect(isAllowedBy(IMG_SRC, "http://lh3.googleusercontent.com/a/example.png")).toBe(false);
  });

  it("keeps provider hosts out of the directives that could run or fetch them", () => {
    // An avatar host belongs in img-src. If one ever appears in script-src or connect-src, it is a
    // script or a request origin, not an image, and this fails.
    for (const directive of ["script-src", "connect-src", "object-src"]) {
      const value = directiveValue(POLICY, directive);
      expect(hasRemoteOrigin(value), `${directive} carries a remote origin: ${value}`).toBe(
        directive === "connect-src"
      );
    }
    // connect-src's only remote origins are the Supabase project, https and wss.
    const connectSrc = directiveValue(POLICY, "connect-src") ?? "";
    expect(isAllowedBy(connectSrc, "https://lh3.googleusercontent.com/a/example.png")).toBe(false);
  });
});
