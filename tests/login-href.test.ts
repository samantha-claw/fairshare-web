// #47: the redirect target a hook uses when the session is gone. Two things are asserted here: that
// the page the visitor was on rides along as `?next=`, and that the value still goes through the
// same gate the login page uses (#29), so a hostile value in the URL is not laundered into it.
import { describe, expect, it } from "vitest";

import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";

describe("#47 loginHref", () => {
  it("is a bare login path when there is nowhere to come back to", () => {
    expect(loginHref()).toBe("/login");
    expect(loginHref(null)).toBe("/login");
    expect(loginHref("")).toBe("/login");
  });

  it("carries the page the visitor was on", () => {
    expect(loginHref("/dashboard/groups/2012fe54-a3cb-47a6-9124-5f36e0b669f5")).toBe(
      "/login?next=%2Fdashboard%2Fgroups%2F2012fe54-a3cb-47a6-9124-5f36e0b669f5"
    );
  });

  it("keeps a query string, so an invite hop survives the round trip", () => {
    const invite = "/join?id=3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90&token=9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";
    expect(loginHref(invite)).toBe(`/login?next=${encodeURIComponent(invite)}`);
  });

  it("refuses a target that would leave the site", () => {
    for (const hostile of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example/login",
      "/\t//evil.example",
      "/%2F%2Fevil.example",
      "evil.example",
    ]) {
      expect(loginHref(hostile)).toBe("/login");
    }
  });
});

describe("#47 currentPathWithSearch", () => {
  it("joins the router pathname and the current query", () => {
    expect(currentPathWithSearch("/dashboard/groups/x", "?tab=expenses")).toBe(
      "/dashboard/groups/x?tab=expenses"
    );
    expect(currentPathWithSearch("/dashboard", "")).toBe("/dashboard");
    expect(currentPathWithSearch("/dashboard", null)).toBe("/dashboard");
  });

  it("accepts a query without its leading question mark", () => {
    expect(currentPathWithSearch("/dashboard", "tab=expenses")).toBe("/dashboard?tab=expenses");
  });

  it("falls back to the root when the pathname is missing or not a path", () => {
    expect(currentPathWithSearch(null, "")).toBe("/");
    expect(currentPathWithSearch("dashboard", "")).toBe("/");
    expect(currentPathWithSearch(null, "?a=1")).toBe("/?a=1");
  });
});
