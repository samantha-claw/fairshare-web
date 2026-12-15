// @vitest-environment jsdom
// #34: the join page strips the token from the URL, so the confirm screen has to survive a reload.
// This tab keeps the invite for that, and these tests hold the store to the two things that matter:
// it hands back only a well-formed invite, and a broken or unavailable storage never breaks a join.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inviteStorageKey, recallInvite, rememberInvite } from "@/lib/join/invite-store";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const OTHER_GROUP = "b1d4a7f2-5c8e-4a3b-9f6d-2e1c0b9a8d70";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("invite store (#34)", () => {
  it("hands back the invite this tab remembered", () => {
    rememberInvite({ groupId: GROUP, token: TOKEN, problem: null });
    expect(sessionStorage.getItem(inviteStorageKey(GROUP))).toBe(TOKEN);
    expect(recallInvite(GROUP)).toEqual({ groupId: GROUP, token: TOKEN, problem: null });
  });

  it("does not store a broken invite", () => {
    rememberInvite({ groupId: GROUP, token: null, problem: "incomplete" });
    rememberInvite({ groupId: null, token: TOKEN, problem: "incomplete" });
    expect(sessionStorage.length).toBe(0);
    expect(recallInvite(GROUP)).toBeNull();
  });

  it("refuses a stored value that is not a token", () => {
    sessionStorage.setItem(inviteStorageKey(GROUP), "not-a-token");
    expect(recallInvite(GROUP)).toBeNull();
  });

  it("keeps groups apart", () => {
    rememberInvite({ groupId: OTHER_GROUP, token: TOKEN, problem: null });
    expect(recallInvite(GROUP)).toBeNull();
  });

  it("answers null when there is nothing stored, or no group id to look up", () => {
    expect(recallInvite(GROUP)).toBeNull();
    expect(recallInvite(null)).toBeNull();
    expect(recallInvite("")).toBeNull();
  });

  it("survives a storage that refuses to write or read", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(() => rememberInvite({ groupId: GROUP, token: TOKEN, problem: null })).not.toThrow();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    expect(recallInvite(GROUP)).toBeNull();
  });
});
