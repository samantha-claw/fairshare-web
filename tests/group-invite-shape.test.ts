// #34/#268: `get_group_details` returns `invite: {active, expires_at}` to the owner and null to
// everyone else. The share modal reads that object, so a renamed field or an extra nesting level
// would silently render "no invite link is active" instead of failing. This holds the parser to
// rejecting the drift loudly.
import { describe, expect, it } from "vitest";

import { parseGroupInvite } from "@/lib/group/invite";

describe("parseGroupInvite (#34)", () => {
  it("returns null for the non-owner payload", () => {
    expect(parseGroupInvite(null)).toBeNull();
    expect(parseGroupInvite(undefined)).toBeNull();
  });

  it("keeps the owner's resting state", () => {
    expect(parseGroupInvite({ active: true, expires_at: "2026-12-21T00:00:00Z" })).toEqual({
      active: true,
      expires_at: "2026-12-21T00:00:00Z",
    });
    expect(parseGroupInvite({ active: false, expires_at: null })).toEqual({
      active: false,
      expires_at: null,
    });
  });

  it("throws when active is not a boolean", () => {
    expect(() => parseGroupInvite({ active: "true", expires_at: null })).toThrow(/active/);
    expect(() => parseGroupInvite({ expires_at: null })).toThrow(/active/);
  });

  it("throws when expires_at is missing, rather than reading it as null", () => {
    expect(() => parseGroupInvite({ active: true })).toThrow(/expires_at/);
  });

  it("throws when expires_at is neither a string nor null", () => {
    expect(() => parseGroupInvite({ active: true, expires_at: 1734739200 })).toThrow(/expires_at/);
  });

  it("throws on a nested payload instead of reporting no active link", () => {
    expect(() => parseGroupInvite({ invite: { active: true, expires_at: null } })).toThrow(/active/);
  });

  it("throws on a non-object", () => {
    expect(() => parseGroupInvite("active")).toThrow();
    expect(() => parseGroupInvite([])).toThrow();
  });
});
