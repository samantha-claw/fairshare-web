// @vitest-environment node
// #460 — which card the not-found boundary renders, and the wire checks that would have caught the
// defect this replaces. On a0bd18e the malformed-id 404 answered with the generic "Page not found"
// card and a link to the marketing home page, while every unit test and the wire check's status
// assertion stayed green: the status was right and the screen was wrong.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  GROUP_NOT_FOUND_HEADER,
  GROUP_NOT_FOUND_MARKER,
  markGroupNotFound,
  notFoundVariant,
} from "@/lib/group-404";

describe("#460 the boundary renders the group card only when middleware marks it", () => {
  it("renders the group card for the marker middleware sets", () => {
    expect(notFoundVariant(GROUP_NOT_FOUND_MARKER)).toBe("group");
  });

  it("falls back to the generic card for anything else", () => {
    for (const value of [null, undefined, "", "1", "groups", "GROUP"]) {
      expect(notFoundVariant(value), String(value)).toBe("page");
    }
  });

  it("marks the rewrite through the override protocol, keeping the locale next-intl put there", () => {
    const rewrite = NextResponse.rewrite(new URL("https://app.example/ar/_group-not-found"), {
      status: 404,
    });
    // What carryLocaleOnto leaves on the rewrite after the intl response is copied.
    rewrite.headers.set("x-middleware-override-headers", "x-next-intl-locale");
    rewrite.headers.set("x-middleware-request-x-next-intl-locale", "ar");

    markGroupNotFound(rewrite);

    const overrides = (rewrite.headers.get("x-middleware-override-headers") ?? "").split(",");
    // The locale next-intl set must survive, or the card renders in the wrong language.
    expect(overrides).toContain("x-next-intl-locale");
    expect(overrides).toContain(GROUP_NOT_FOUND_HEADER);
    // The value travels as the prefixed header Next maps onto the request the boundary reads.
    expect(rewrite.headers.get(`x-middleware-request-${GROUP_NOT_FOUND_HEADER}`)).toBe(
      GROUP_NOT_FOUND_MARKER
    );
    expect(rewrite.status).toBe(404);
  });

  it("does not repeat itself when it marks an already-marked response", () => {
    const rewrite = NextResponse.rewrite(new URL("https://app.example/en/_group-not-found"), {
      status: 404,
    });
    markGroupNotFound(markGroupNotFound(rewrite));

    const overrides = (rewrite.headers.get("x-middleware-override-headers") ?? "").split(",");
    expect(overrides.filter((name) => name === GROUP_NOT_FOUND_HEADER)).toHaveLength(1);
  });

  it("names the header the middleware and the boundary share", () => {
    // One constant, imported by both, so a rename cannot leave the boundary reading a header
    // nothing sets.
    const boundary = fs.readFileSync(path.join(process.cwd(), "app/not-found.tsx"), "utf8");
    const middleware = fs.readFileSync(path.join(process.cwd(), "middleware.ts"), "utf8");
    expect(boundary).toContain("GROUP_NOT_FOUND_HEADER");
    expect(boundary).toContain('from "@/lib/group-404"');
    // The middleware does not name the header: it calls the helper that owns it, so a rename cannot
    // leave one half writing a header the other no longer reads.
    expect(middleware).toContain("markGroupNotFound");
    expect(middleware).toContain('from "./lib/group-404"');
    expect(GROUP_NOT_FOUND_HEADER).toBe("x-fairshare-group-404");
  });

  it("renders the group card from the boundary itself, not only decides the variant", () => {
    // The decision and the render are two halves: on a0bd18e the decision existed and the deployment
    // still showed the generic card. Deleting the group branch here left all 55 other tests green -
    // measured - so this holds the branch itself, and the wire check holds what the browser gets.
    const boundary = fs.readFileSync(path.join(process.cwd(), "app/not-found.tsx"), "utf8");

    expect(boundary).toContain('variant === "group"');
    expect(boundary).toContain('t("groupNotFound")');
    expect(boundary).toContain('t("backToGroups")');
    expect(boundary).toContain('href="/dashboard/groups"');
    // And the generic card is still what an unmarked miss gets.
    expect(boundary).toContain('t("backHome")');
    expect(boundary).toContain('href="/"');
  });
});
