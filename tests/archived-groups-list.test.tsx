// @vitest-environment jsdom
// #477 — the archived groups list. Three things here were wrong in the first draft of this hook and
// each of them fails quietly on a screen that still looks fine, which is why they are pinned:
//
//   * a bucket with no currency was labelled "USD", so an amount in an unknown currency got a dollar
//     sign and nobody re-checks a number that has a symbol on it;
//   * a group id whose `groups` row did not come back rendered a blank title, which reads as a
//     rendering bug rather than as a read that failed;
//   * the list claimed the database's order, but `my_archived_groups()` has no outer ORDER BY, so two
//     reads could show the same groups in two orders.
//
// The last case is static: the archive page exists and works, and until something links to it the
// feature is only reachable by typing the URL, which is the dead end #477 set out to remove.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  groupRows: { data: [] as { id: string; name: string; archived_at: string | null }[], error: null as unknown },
  getUser: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next-intl", () => ({ useLocale: () => "en" }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: h.replace, refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/groups",
  Link: "a",
}));
// `createClient` is a module-level singleton in the app, so this returns one object too - a fresh
// client per render would re-run the hook's effect forever and the test would hang rather than fail.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: h.getUser },
    rpc: h.rpc,
    from: () => ({ select: () => ({ in: () => Promise.resolve(h.groupRows) }) }),
  }),
}));

import { useArchivedGroups } from "@/hooks/use-archived-groups";

/** One row of `my_archived_groups()`: a member's balance in one currency bucket of one group. */
function row(over: Record<string, unknown> = {}) {
  return {
    group_id: "g1",
    user_id: ME,
    display_name: "Kli",
    avatar_url: null,
    total_paid: 10,
    total_owed: 4,
    net_balance: 6,
    currency: "USD",
    ...over,
  };
}

async function read() {
  const { result } = renderHook(() => useArchivedGroups());
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}

beforeEach(() => {
  h.rpc.mockReset();
  h.getUser.mockReset();
  h.getUser.mockResolvedValue({ data: { user: { id: ME } }, error: null });
  h.groupRows = { data: [], error: null };
});

afterEach(cleanup);

describe("#477 the archived groups hook", () => {
  it("drops a bucket that has no currency instead of labelling it USD", async () => {
    h.rpc.mockResolvedValue({
      data: [row(), row({ currency: null, net_balance: 99 })],
      error: null,
    });
    h.groupRows = { data: [{ id: "g1", name: "Trip", archived_at: null }], error: null };

    const result = await read();

    expect(result.current.failed).toBe(false);
    expect(result.current.groups).toHaveLength(1);
    expect(result.current.groups[0].balances).toEqual([
      { currency: "USD", totalPaid: 10, totalOwed: 4, netBalance: 6 },
    ]);
    // The unlabelled 99 is gone rather than printed under a dollar sign.
    expect(result.current.groups[0].balances.some((b) => b.netBalance === 99)).toBe(false);
  });

  it("still lists a group whose only money has no currency, with no money line", async () => {
    h.rpc.mockResolvedValue({ data: [row({ currency: null, net_balance: 12 })], error: null });
    h.groupRows = { data: [{ id: "g1", name: "Trip", archived_at: null }], error: null };

    const result = await read();

    expect(result.current.groups).toHaveLength(1);
    expect(result.current.groups[0].name).toBe("Trip");
    expect(result.current.groups[0].balances).toEqual([]);
  });

  it("reports a failed read rather than a blank name when a group row does not come back", async () => {
    h.rpc.mockResolvedValue({ data: [row({ group_id: "g2" })], error: null });
    h.groupRows = { data: [], error: null };

    const result = await read();

    // `groups.name` is NOT NULL, so a missing name is a read that did not come back whole - RLS or a
    // race - and "could not load" is true where an empty title would be a guess.
    expect(result.current.failed).toBe(true);
    expect(result.current.groups).toEqual([]);
  });

  it("carries the archive date the card prints, read with the name", async () => {
    h.rpc.mockResolvedValue({ data: [row()], error: null });
    h.groupRows = {
      data: [{ id: "g1", name: "Trip", archived_at: "2026-12-20T10:00:00Z" }],
      error: null,
    };

    const result = await read();

    expect(result.current.groups[0].archivedAt).toBe("2026-12-20T10:00:00Z");
  });

  it("sorts by name rather than trusting the order the function returned", async () => {
    h.rpc.mockResolvedValue({
      data: [
        row({ group_id: "gz", currency: "USD" }),
        row({ group_id: "ga", currency: "USD" }),
      ],
      error: null,
    });
    h.groupRows = {
      data: [
        { id: "gz", name: "Zulu", archived_at: null },
        { id: "ga", name: "Alpha", archived_at: null },
      ],
      error: null,
    };

    const result = await read();

    expect(result.current.groups.map((g) => g.name)).toEqual(["Alpha", "Zulu"]);
  });

  it("keeps one bucket per currency and never adds them together", async () => {
    h.rpc.mockResolvedValue({
      data: [
        row({ currency: "USD", net_balance: 6 }),
        row({ currency: "EGP", net_balance: -40 }),
      ],
      error: null,
    });
    h.groupRows = { data: [{ id: "g1", name: "Trip", archived_at: null }], error: null };

    const result = await read();

    expect(result.current.groups[0].balances).toEqual([
      { currency: "USD", totalPaid: 10, totalOwed: 4, netBalance: 6 },
      { currency: "EGP", totalPaid: 10, totalOwed: 4, netBalance: -40 },
    ]);
  });
});

/** Every .ts/.tsx file under a directory, for the convention checks below. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("#477 the archive is reachable", () => {
  it("links to the archive page from the groups list", () => {
    const page = readFileSync(
      join(process.cwd(), "app/[locale]/dashboard/groups/page.tsx"),
      "utf8"
    );

    // A link labelled with the archive page's own heading, so no new string was needed for it.
    expect(page).toContain('href="/dashboard/groups/archived"');
    expect(page).toContain('useTranslations("archive")');
    // And through the locale-aware Link, like every other dashboard screen.
    expect(page).toContain('from "@/i18n/navigation"');
  });

  it("keeps next/link out of the app, which is the #276/#278/#279 defect", () => {
    const offenders = ["app", "components", "hooks"]
      .flatMap((dir) => sourceFiles(join(process.cwd(), dir)))
      .filter((file) => /from\s+["']next\/link["']/.test(readFileSync(file, "utf8")));

    expect(offenders).toEqual([]);
  });
});
