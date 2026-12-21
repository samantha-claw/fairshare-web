// @vitest-environment jsdom
// PR A: the error screen printed `error.message` verbatim in production, always expanded. That is how
// a user came to read the internal "Unsupported currency: SDG" instead of a sentence about the page.
// The raw exception is for the developer running the build; in production the digest is the only part
// that helps, because it is what ties the screen to a server log.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { RouteErrorBoundary } from "@/components/ui/route-error-boundary";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));
const RAW = "Unsupported currency: SDG";

function renderBoundary(digest?: string) {
  const error = Object.assign(new Error(RAW), digest ? { digest } : {});
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RouteErrorBoundary error={error} reset={() => {}} context="this group" />
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.restoreAllMocks();
});

describe("route error boundary", () => {
  it("shows the raw exception while developing", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderBoundary();

    expect(screen.getByText(RAW)).toBeTruthy();
    expect(screen.getByText(messages.errors.errorDetails, { exact: false })).toBeTruthy();
  });

  it("does not print the raw exception in a production build", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    renderBoundary();

    expect(screen.queryByText(RAW)).toBeNull();
    expect(screen.queryByText(messages.errors.errorDetails, { exact: false })).toBeNull();
    // The screen still has to say something, or hiding the message would just be a blank page.
    expect(screen.getByText(messages.errors.somethingWentWrong)).toBeTruthy();
  });

  it("keeps the digest in production, which is the part support can look up", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    renderBoundary("abc123");

    expect(screen.getByText(/abc123/)).toBeTruthy();
    expect(screen.queryByText(RAW)).toBeNull();
  });
});
