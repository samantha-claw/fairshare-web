// @vitest-environment jsdom
//
// #193: the stranger view. Each case here is one of API's five conditions, because a condition with no
// case is a condition that the next refactor is free to break.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import en from "@/messages/en.json";
import ar from "@/messages/ar.json";

const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc }),
}));

const { StrangerProfile } = await import("@/app/[locale]/dashboard/u/[username]/_components/stranger-profile");

const renderView = (locale: "en" | "ar", username = "khaled") =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : ar}>
      <StrangerProfile username={username} />
    </NextIntlClientProvider>
  );

beforeEach(() => {
  rpc.mockReset();
});
afterEach(cleanup);

describe("#193 the stranger view reads only through the RPC", () => {
  it("calls find_user_by_exact_username with the username and nothing else", async () => {
    rpc.mockResolvedValue({ data: [{ id: "u1", username: "khaled", display_name: "Khaled", avatar_url: null }], error: null });
    renderView("en");
    await screen.findByText("Khaled");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("find_user_by_exact_username");
    expect(rpc.mock.calls[0][1]).toEqual({ _username: "khaled" });
  });

  it("has no profiles read anywhere in the route, the view or the hook", () => {
    const sources = [
      "app/[locale]/dashboard/u/[username]/page.tsx",
      "app/[locale]/dashboard/u/[username]/_components/stranger-profile.tsx",
      "hooks/use-stranger-profile.ts",
    ].map((file) => readFileSync(file, "utf8"));
    for (const source of sources) {
      expect(source).not.toMatch(/from\(\s*["']profiles["']\s*\)/);
      expect(source).not.toMatch(/from\(\s*["']friendships["']\s*\)/);
    }
  });
});

describe("#193 the view says nothing about visibility", () => {
  it("renders the name and the handle with no private copy and no lock", async () => {
    rpc.mockResolvedValue({ data: [{ id: "u1", username: "khaled", display_name: "Khaled", avatar_url: null }], error: null });
    const { container } = renderView("en");
    await screen.findByText("Khaled");
    const text = (container.textContent ?? "").toLowerCase();
    expect(text).toContain("khaled");
    expect(text).not.toContain("private");
    expect(text).not.toContain("locked");
    expect(container.querySelector("svg.lucide-lock")).toBeNull();

    cleanup();
    const arabic = renderView("ar");
    await waitFor(() => expect(arabic.container.textContent ?? "").toContain("khaled"));
    expect(arabic.container.textContent ?? "").not.toContain("خاص");
  });
});

describe("#193 a missing row and a failed lookup render the same view", () => {
  it("gives the same text for an empty result and for an error", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const missing = renderView("en");
    await waitFor(() => expect(missing.container.textContent ?? "").not.toBe(""));
    const missingText = missing.container.textContent ?? "";
    cleanup();

    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const failed = renderView("en");
    await waitFor(() => expect(failed.container.textContent ?? "").not.toBe(""));
    expect(failed.container.textContent ?? "").toBe(missingText);
  });
});

describe("#193 a private profile renders, it does not read as not-found", () => {
  it("shows the four fields for a row the viewer cannot read, with no visibility copy", async () => {
    // Condition 4 as corrected: missing, failed lookup, empty segment and self share one not-found view;
    // a private profile is not one of them - it renders the four fields the RPC returns, and says nothing
    // about visibility while doing it. The RPC cannot distinguish private from public, which is the point.
    rpc.mockResolvedValue({
      data: [{ id: "u1", username: "khaled", display_name: "Khaled", avatar_url: null }],
      error: null,
    });
    const { container } = renderView("en");
    await screen.findByText("Khaled");
    // The handle is an icon plus an isolated <bdi>, not one text node.
    const handle = container.querySelector('bdi[dir="ltr"]');
    expect(handle?.textContent).toBe("khaled");
    expect(screen.getByRole("button", { name: /add friend/i })).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/unavailable|private/i);
    expect(container.querySelector("svg.lucide-lock")).toBeNull();
  });
});

describe("#193 a refused request is not reported as sent", () => {
  it("keeps the button offering to send when the server refuses", async () => {
    // The view has no pending state to show: the RPC returns four fields and nothing about the
    // relationship, and condition 1 forbids a second read. So the honest behaviour on a duplicate is the
    // server's refusal, and the view must not claim a success it did not get.
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "find_user_by_exact_username") {
        return { data: [{ id: "u1", username: "khaled", display_name: "Khaled", avatar_url: null }], error: null };
      }
      return { data: null, error: { message: "a pending request already exists" } };
    });
    const { container } = renderView("en");
    const button = await screen.findByRole("button", { name: /add friend/i });
    button.click();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("send_friend_request", { target_username: "khaled" }));
    await waitFor(() => expect(container.textContent ?? "").not.toContain("Sending"));
    expect(container.textContent ?? "").not.toContain("Request sent");
    expect(screen.getByRole("button", { name: /add friend/i })).toBeTruthy();
  });
});

describe("#193 a successful request is sent with the username", () => {
  it("calls send_friend_request with the username, not the id, and shows sent only after it resolves", async () => {
    const deferred: { resolve?: (value: { data: null; error: null }) => void } = {};
    rpc.mockImplementation((fn: string) => {
      if (fn === "find_user_by_exact_username") {
        return Promise.resolve({ data: [{ id: "u1", username: "khaled", display_name: "Khaled", avatar_url: null }], error: null });
      }
      return new Promise((resolve) => {
        deferred.resolve = resolve;
      });
    });
    const { container } = renderView("en");
    const button = await screen.findByRole("button", { name: /add friend/i });
    button.click();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("send_friend_request", { target_username: "khaled" }));
    // Still in flight: the view must not have claimed success yet.
    expect(container.textContent ?? "").not.toContain("Request sent");
    deferred.resolve?.({ data: null, error: null });
    await waitFor(() => expect(container.textContent ?? "").toContain("Request sent"));
  });
});

describe("#193 the route is not indexable", () => {
  it("declares robots noindex", async () => {
    const page = await import("@/app/[locale]/dashboard/u/[username]/page");
    expect(page.metadata.robots).toEqual({ index: false, follow: false });
  });
});
