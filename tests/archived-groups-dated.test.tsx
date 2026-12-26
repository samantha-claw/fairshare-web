// @vitest-environment jsdom
// #477: an archived card said "Read-only" and nothing else, so a person who archived a group months
// ago had no way to see when. `get_group_details` and `groups.archived_at` both carry the instant, so
// the line is specific. Rendered against the real English catalogue.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";

const h = vi.hoisted(() => ({ groups: [] as unknown[] }));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, className }: { href: unknown; children: React.ReactNode; className?: string }) => (
    <a href={typeof href === "string" ? href : "#"} className={className}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/use-archived-groups", () => ({
  useArchivedGroups: () => ({ loading: false, failed: false, groups: h.groups, refetch: vi.fn() }),
}));

import ArchivedGroupsPage from "@/app/[locale]/dashboard/groups/archived/page";

const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));

function renderPage() {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ArchivedGroupsPage />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#477 an archived card says when", () => {
  it("prints the date the group was archived", () => {
    h.groups = [{ groupId: "g1", name: "Trip", archivedAt: "2026-12-20T10:00:00Z", balances: [] }];
    renderPage();

    expect(document.body.textContent).toContain("Read-only since Dec 20, 2026");
  });

  it("falls back to the undated line when the read carries no date", () => {
    h.groups = [{ groupId: "g1", name: "Trip", archivedAt: null, balances: [] }];
    renderPage();

    expect(document.body.textContent).toContain("Read-only");
    expect(document.body.textContent).not.toContain("Read-only since");
  });

  it("falls back rather than printing an unparseable date", () => {
    h.groups = [{ groupId: "g1", name: "Trip", archivedAt: "not-a-date", balances: [] }];
    renderPage();

    expect(document.body.textContent).not.toContain("Invalid Date");
    expect(document.body.textContent).not.toContain("Read-only since");
  });
});
