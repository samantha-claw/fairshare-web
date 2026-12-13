// #29: the OAuth callback is the other auth redirect a link can reach, so it is covered here too.
// Today it reads no `next` at all: it always lands on the dashboard for the path's locale. That means
// it has no redirect surface, and the test pins that so #48 (forwarding `next` through OAuth) has to
// change this file and use the same gate when it does.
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

  it("does not follow a legitimate next either, because it reads none", async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { access_token: "test" } }, error: null });
    const response = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=abc&next=${encodeURIComponent("/join?id=1")}`)
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/dashboard`);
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
