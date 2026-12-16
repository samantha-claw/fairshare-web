// #29: the OAuth callback is the other auth redirect a link can reach, so it is covered here too.
// #48 changed what it does with `next`: it used to ignore it entirely and always land on the
// dashboard, which lost the invite for anyone who signed in with Google. It now forwards it through
// `safeNextPath`, the same gate the password readers use, so the hostile cases below still have to
// land on the dashboard. This file was written to be changed by #48; this is that change.
import { describe, expect, it, vi } from "vitest";

const exchangeCodeForSession = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession } }),
}));

import { GET } from "@/app/[locale]/auth/callback/route";

const ORIGIN = "https://fairshare.test";

describe("the OAuth callback (#29)", () => {
  it("does not follow a hostile next", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const response = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=abc&next=${encodeURIComponent("//evil.example")}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/dashboard`);
  });

  it("follows a legitimate next, which is the whole point of #48", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const response = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=abc&next=${encodeURIComponent("/join?id=1")}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/join?id=1`);
  });

  it("keeps an invite's query string intact through the locale prefix", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const invite = "/join?id=3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90&token=9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";
    const response = await GET(
      new Request(`${ORIGIN}/ar/auth/callback?code=abc&next=${encodeURIComponent(invite)}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/ar${invite}`);
  });

  it("does not prefix a target that already carries the locale", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const response = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=abc&next=${encodeURIComponent("/en/dashboard/groups/x")}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/dashboard/groups/x`);
  });

  it("keeps the locale of the path it was called on", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const response = await GET(new Request(`${ORIGIN}/ar/auth/callback?code=abc`));
    expect(response.headers.get("location")).toBe(`${ORIGIN}/ar/dashboard`);
  });

  it("sends a failed exchange to the login page, not to next", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: null }, error: { message: "bad code" } });
    const response = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=abc&next=${encodeURIComponent("//evil.example")}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/login?error=auth_failed`);
  });
});
