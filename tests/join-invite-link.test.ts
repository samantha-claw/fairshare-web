import { describe, expect, it } from "vitest";
import {
  buildJoinPath,
  buildJoinReturnPath,
  buildJoinUrl,
  buildLoginHref,
  readInvite,
  scannedJoinTarget,
} from "@/lib/join/invite-link";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";

describe("readInvite (#45)", () => {
  it("reads a complete invite link", () => {
    expect(readInvite(`?id=${GROUP}&token=${TOKEN}`)).toEqual({
      groupId: GROUP,
      token: TOKEN,
      problem: null,
    });
  });

  it("accepts a URLSearchParams as well as a query string", () => {
    const params = new URLSearchParams({ id: GROUP, token: TOKEN });
    expect(readInvite(params).problem).toBeNull();
  });

  it("is incomplete when the token is missing", () => {
    expect(readInvite(`?id=${GROUP}`)).toEqual({
      groupId: GROUP,
      token: null,
      problem: "incomplete",
    });
  });

  it("is incomplete when the group id is missing", () => {
    expect(readInvite(`?token=${TOKEN}`)).toEqual({
      groupId: null,
      token: TOKEN,
      problem: "incomplete",
    });
  });

  it("is incomplete for blank or whitespace values, not invalid", () => {
    expect(readInvite(`?id=${GROUP}&token=`).problem).toBe("incomplete");
    expect(readInvite(`?id=&token=${TOKEN}`).problem).toBe("incomplete");
    expect(readInvite(`?id=${GROUP}&token=%20%20`).problem).toBe("incomplete");
  });

  it("is incomplete with no query at all", () => {
    expect(readInvite("").problem).toBe("incomplete");
  });

  it("trims a token that arrived with surrounding spaces", () => {
    expect(readInvite(`?id=${GROUP}&token=%20${TOKEN}%20`)).toEqual({
      groupId: GROUP,
      token: TOKEN,
      problem: null,
    });
  });

  it("is invalid when the token is not a uuid, so the RPC never sees a raw 22P02", () => {
    expect(readInvite(`?id=${GROUP}&token=not-a-token`)).toEqual({
      groupId: GROUP,
      token: "not-a-token",
      problem: "invalid",
    });
  });

  it("is invalid when the group id is not a uuid", () => {
    expect(readInvite(`?id=42&token=${TOKEN}`).problem).toBe("invalid");
  });

  it("ignores an incoming next, so this page cannot become the open redirect in #29", () => {
    const invite = readInvite(`?id=${GROUP}&token=${TOKEN}&next=//evil.com`);
    expect(invite.problem).toBeNull();
    expect(Object.keys(invite).sort()).toEqual(["groupId", "problem", "token"]);
    expect(buildLoginHref(invite)).not.toContain("evil.com");
  });
});

describe("join paths (#45)", () => {
  it("builds the app-relative join path", () => {
    expect(buildJoinPath(GROUP, TOKEN)).toBe(`/join?id=${GROUP}&token=${TOKEN}`);
  });

  it("encodes both values", () => {
    const path = buildJoinPath("a b", "c&d");
    expect(path).toBe("/join?id=a+b&token=c%26d");
    expect(readInvite(path.split("?")[1])).toEqual({ groupId: "a b", token: "c&d", problem: "invalid" });
  });

  it("round-trips a complete link back to the same invite", () => {
    const invite = readInvite(`?id=${GROUP}&token=${TOKEN}`);
    expect(readInvite(buildJoinReturnPath(invite)!.split("?")[1])).toEqual(invite);
  });

  it("returns no return path for a broken invite", () => {
    expect(buildJoinReturnPath(readInvite(`?id=${GROUP}`))).toBeNull();
    expect(buildJoinReturnPath(readInvite(`?id=${GROUP}&token=nope`))).toBeNull();
  });
});

describe("the sign-in hop (#45)", () => {
  it("sends a signed-out visitor to login with the invite encoded as next", () => {
    const href = buildLoginHref(readInvite(`?id=${GROUP}&token=${TOKEN}`));
    expect(href).toBe(`/login?next=${encodeURIComponent(`/join?id=${GROUP}&token=${TOKEN}`)}`);
  });

  it("keeps the hop app-relative, never protocol-relative or absolute", () => {
    const href = buildLoginHref(readInvite(`?id=${GROUP}&token=${TOKEN}`))!;
    expect(href.startsWith("/login?")).toBe(true);
    expect(href.startsWith("//")).toBe(false);
    expect(href).not.toMatch(/^[a-z]+:/i);
  });

  it("decodes back to a path the login page can push, with the token intact", () => {
    const href = buildLoginHref(readInvite(`?id=${GROUP}&token=${TOKEN}`))!;
    const next = new URL(href, "https://fairshare.test").searchParams.get("next");
    expect(next).toBe(`/join?id=${GROUP}&token=${TOKEN}`);
    expect(readInvite(next!.split("?")[1])).toEqual({
      groupId: GROUP,
      token: TOKEN,
      problem: null,
    });
  });

  it("builds no hop for a broken invite", () => {
    expect(buildLoginHref(readInvite(`?id=${GROUP}`))).toBeNull();
    expect(buildLoginHref(readInvite(`?id=${GROUP}&token=not-a-token`))).toBeNull();
  });
});

describe("buildJoinUrl (#34)", () => {
  it("builds the absolute link from a token the page holds", () => {
    expect(buildJoinUrl("https://app.example.com", GROUP, TOKEN)).toBe(
      `https://app.example.com/join?id=${GROUP}&token=${TOKEN}`
    );
  });

  it("returns nothing rather than a tokenless link", () => {
    // A link with no token looks shareable and cannot join, which is what #268 would have produced
    // everywhere if the app kept building one from the old column.
    expect(buildJoinUrl("https://app.example.com", GROUP, null)).toBe("");
    expect(buildJoinUrl("https://app.example.com", GROUP, "")).toBe("");
    expect(buildJoinUrl("https://app.example.com", GROUP, undefined)).toBe("");
  });
});

describe("scannedJoinTarget (#34)", () => {
  it("reads a usable scanned invite into the href the scanner should open", () => {
    expect(scannedJoinTarget(`https://app.example.com/join?id=${GROUP}&token=${TOKEN}`)).toEqual({
      href: `/join?id=${GROUP}&token=${TOKEN}`,
      groupId: GROUP,
      token: TOKEN,
    });
  });

  it("reports a join link with no token instead of opening a tokenless invite", () => {
    expect(scannedJoinTarget(`https://app.example.com/join?id=${GROUP}`)).toEqual({
      problem: "incomplete",
    });
    expect(scannedJoinTarget("https://app.example.com/join")).toEqual({ problem: "incomplete" });
  });

  it("reports a join link whose ids are not uuids", () => {
    expect(scannedJoinTarget("https://app.example.com/join?id=abc&token=def")).toEqual({
      problem: "invalid",
    });
  });

  it("returns null for a URL that is not a join link at all", () => {
    expect(scannedJoinTarget(`https://app.example.com/dashboard/groups/${GROUP}`)).toBeNull();
    expect(scannedJoinTarget("not a url")).toBeNull();
  });
});
