import { describe, expect, it } from "vitest";
import { DEFAULT_POST_AUTH_PATH, safeNextPath } from "@/lib/auth/safe-next";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";
const INVITE = `/join?id=${GROUP}&token=${TOKEN}`;

describe("safeNextPath: values a post-sign-in redirect may follow (#29)", () => {
  const allowed: [string, string][] = [
    ["/dashboard", "/dashboard"],
    ["/dashboard/groups", "/dashboard/groups"],
    [INVITE, INVITE],
    [`/ar${INVITE}`, `/ar${INVITE}`],
    ["/dashboard/groups/abc-123#expenses", "/dashboard/groups/abc-123#expenses"],
    ["/a%20b", "/a%20b"],
    // A same-origin path that happens to carry a hostile value in its query. The page it points at
    // reads that value later and the gate refuses it there, so the path itself is allowed and the
    // login bounce is harmless (covered in the last case below).
    ["/login?next=%2F%2Fevil.example", "/login?next=%2F%2Fevil.example"],
  ];

  it.each(allowed)("keeps %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  // Labeled pairs: a control character in a test title turns the CI log into a binary file.
  const rejected: [string, string][] = [
    ["protocol-relative", "//evil.example"],
    ["backslash after the slash", "/\\evil.example"],
    ["triple slash", "///evil.example"],
    ["absolute https", "https://evil.example"],
    ["absolute http", "http://evil.example"],
    ["javascript scheme", "javascript:alert(1)"],
    ["mixed-case javascript scheme", "JavaScript:alert(1)"],
    ["data scheme", "data:text/html,<script>alert(1)</script>"],
    ["mailto scheme", "mailto:someone@evil.example"],
    ["bare host", "evil.example"],
    ["bare query", "?next=//evil.example"],
    ["bare hash", "#/dashboard"],
    // Encoded forms: same-origin as written, protocol-relative after one decode.
    ["encoded protocol-relative", "/%2F%2Fevil.example"],
    ["lowercase encoded protocol-relative", "/%2f%2fevil.example"],
    ["encoded backslash", "/%5Cevil.example"],
    // Control characters, which the URL parser strips before reading the host.
    ["tab before the host", "/\t//evil.example"],
    ["newline before the host", "/\n//evil.example"],
    ["null byte before the host", "/\u0000//evil.example"],
    ["crlf header injection", "/dashboard\r\nSet-Cookie: x=1"],
    // Leading whitespace is trimmed before the checks, so this is the protocol-relative case.
    ["leading space", " //evil.example"],
    ["empty", ""],
    ["only whitespace", "   "],
  ];

  it.each(rejected)("refuses %s", (_label, input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_POST_AUTH_PATH);
  });

  it.each([null, undefined, 42, {}, [], true])("refuses the non-string %s", (input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_POST_AUTH_PATH);
  });

  it("uses the caller's fallback when one is given", () => {
    expect(safeNextPath("//evil.example", "/login")).toBe("/login");
    expect(safeNextPath(null, "/login")).toBe("/login");
  });

  it("keeps the invite query string byte for byte, so #45's hop still round-trips", () => {
    const kept = safeNextPath(INVITE);
    expect(kept).toBe(INVITE);
    expect(new URL(kept, "https://fairshare.test").searchParams.get("token")).toBe(TOKEN);
  });

  it("lets a hostile value bounce once through /login and then refuses it", () => {
    // `/login?next=//evil.example` is a same-origin path, so the first hop is allowed. Signing in
    // again reads the inner value, and that read is refused, so the bounce ends on the dashboard.
    const bounce = safeNextPath("/login?next=%2F%2Fevil.example");
    const inner = new URL(bounce, "https://fairshare.test").searchParams.get("next");
    expect(inner).toBe("//evil.example");
    expect(safeNextPath(inner)).toBe(DEFAULT_POST_AUTH_PATH);
  });
});
