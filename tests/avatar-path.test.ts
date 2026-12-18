// #33 + #241 — the two rules the avatar storage app half rests on: one key per upload, and the app
// deletes only objects under the caller's own prefix. Both are tested here on their own, because a
// mistake in either is invisible in a screen test until it has already deleted the wrong thing.
import { describe, expect, it, vi } from "vitest";
import {
  avatarObjectPath,
  avatarPrefix,
  isOwnAvatarObject,
  newAvatarObjectPath,
} from "@/lib/avatar-path";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const BUCKET = "https://xyz.supabase.co/storage/v1/object/public/avatars";

describe("the key an upload writes to", () => {
  it("sits under the caller's own prefix", () => {
    expect(newAvatarObjectPath(ME).startsWith(avatarPrefix(ME))).toBe(true);
  });

  it("is different for every upload, so a new photo cannot overwrite the old bytes", () => {
    const keys = new Set(Array.from({ length: 200 }, () => newAvatarObjectPath(ME)));
    expect(keys.size).toBe(200);
  });

  it("is not the constant path #241 was about", () => {
    expect(newAvatarObjectPath(ME)).not.toBe(`${ME}/profile_image`);
  });

  it("still varies when the browser has no crypto.randomUUID", () => {
    // The fallback only runs when the function is absent, so it is deleted from the prototype for the
    // duration of this test rather than stubbed to throw.
    const proto = Object.getPrototypeOf(globalThis.crypto) as Record<string, unknown>;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "randomUUID");
    expect(descriptor).toBeTruthy();
    delete proto.randomUUID;
    try {
      const keys = new Set(Array.from({ length: 50 }, () => newAvatarObjectPath(ME)));
      expect(keys.size).toBe(50);
      for (const key of keys) expect(key.startsWith(`${ME}/`)).toBe(true);
    } finally {
      Object.defineProperty(proto, "randomUUID", descriptor!);
    }
  });

  it("accepts an injected unique part, which is what makes it testable", () => {
    expect(newAvatarObjectPath(ME, "abc")).toBe(`${ME}/abc`);
  });
});

describe("the path behind a stored URL", () => {
  it("reads a public object out of our bucket", () => {
    expect(avatarObjectPath(`${BUCKET}/${ME}/profile_image`)).toBe(`${ME}/profile_image`);
    expect(avatarObjectPath(`${BUCKET}/${ME}/3f9a1c2e`)).toBe(`${ME}/3f9a1c2e`);
  });

  it("ignores an older upload's cache-buster", () => {
    expect(avatarObjectPath(`${BUCKET}/${ME}/profile_image?t=1700000000`)).toBe(
      `${ME}/profile_image`
    );
  });

  it("refuses a host that merely contains our domain", () => {
    // A substring test over the whole URL accepted this; the host check does not.
    expect(avatarObjectPath(`https://supabase.co.evil.example/avatars/${ME}/x`)).toBeNull();
    expect(avatarObjectPath(`https://evil.example/supabase.co/avatars/${ME}/x`)).toBeNull();
    // And a real Supabase host still parses, project ref or not.
    expect(avatarObjectPath(`https://supabase.co/storage/v1/object/public/avatars/${ME}/x`)).toBe(
      `${ME}/x`
    );
  });

  it("returns null for a picture that is not ours", () => {
    expect(avatarObjectPath("https://lh3.googleusercontent.com/a/abc")).toBeNull();
    expect(avatarObjectPath("")).toBeNull();
    expect(avatarObjectPath("not a url")).toBeNull();
    expect(avatarObjectPath("https://xyz.supabase.co/storage/v1/object/public/other/x")).toBeNull();
  });
});

describe("which objects the app may delete", () => {
  it("allows its own", () => {
    expect(isOwnAvatarObject(`${ME}/profile_image`, ME)).toBe(true);
    expect(isOwnAvatarObject(`${ME}/3f9a1c2e`, ME)).toBe(true);
  });

  it("refuses another user's object in the same bucket", () => {
    // #33: the path came from a column the user writes, so this is the case that matters.
    expect(isOwnAvatarObject(`${OTHER}/profile_image`, ME)).toBe(false);
  });

  it("refuses a path that climbs out of the prefix", () => {
    expect(isOwnAvatarObject(`${ME}/../${OTHER}/profile_image`, ME)).toBe(false);
  });

  it("refuses a nested key and an empty name", () => {
    expect(isOwnAvatarObject(`${ME}/`, ME)).toBe(false);
    expect(isOwnAvatarObject(`${ME}/a/b`, ME)).toBe(false);
    expect(isOwnAvatarObject(ME, ME)).toBe(false);
  });

  it("refuses everything when there is no user or no path", () => {
    expect(isOwnAvatarObject(null, ME)).toBe(false);
    expect(isOwnAvatarObject(`${ME}/x`, null)).toBe(false);
  });
});
