// @vitest-environment jsdom
// #265 — the group surface renders `activity_log`, a table nothing in the app read before. These pin
// the two ways that can go wrong quietly: an unknown action reaching the screen as raw enum text, and
// a transfer row that cannot name the people it is about. The copy comes from the real English
// catalog, so a missing key fails here rather than shipping as a bare key on the page.
import { Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { ActivityLogRow, Member } from "@/types/group";

const GROUP = "22222222-3333-4444-5555-666666666666";

const h = vi.hoisted(() => ({
  rows: [] as ActivityLogRow[],
  error: null as null | { message?: string },
  calls: [] as { method: string; args: unknown[] }[],
  /** The catalog the feed reads. Both locales are real files, so a key missing from either fails. */
  locale: "en" as "en" | "ar",
}));

vi.mock("next-intl", async () => {
  const messages = (await import("../messages/en.json")).default as unknown as Record<
    string,
    Record<string, string>
  >;
  const arabic = (await import("../messages/ar.json")).default as unknown as Record<
    string,
    Record<string, string>
  >;
  const interpolate = (raw: string, values: Record<string, unknown>) =>
    raw.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));

  // #660: the catalogue's sentences carry `<expense>`/`<from>` tags, so the mock renders them the way
  // next-intl does - the tag function receives the run inside the tags. Without this the rich
  // sentences would render as markup and the isolation assertions below would be testing this file.
  const renderRich = (raw: string, values: Record<string, unknown>): React.ReactNode => {
    const parts: React.ReactNode[] = [];
    const pattern = /<(\w+)>([\s\S]*?)<\/\1>/g;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw))) {
      if (match.index > cursor) parts.push(interpolate(raw.slice(cursor, match.index), values));
      const tag = values[match[1]];
      const inner = interpolate(match[2], values);
      const rendered =
        typeof tag === "function" ? (tag as (chunks: React.ReactNode) => React.ReactNode)(inner) : inner;
      parts.push(<Fragment key={match.index}>{rendered}</Fragment>);
      cursor = match.index + match[0].length;
    }
    if (cursor < raw.length) parts.push(interpolate(raw.slice(cursor), values));
    return <>{parts}</>;
  };

  return {
    useLocale: () => h.locale,
    useTranslations: (namespace?: string) => {
      const catalog = h.locale === "ar" ? arabic : messages;
      const table = namespace ? catalog[namespace] : catalog;
      const t = (key: string, values?: Record<string, unknown>) => {
        const raw = table?.[key];
        // A missing key is a bug in the catalog, not a rendering detail.
        if (typeof raw !== "string") throw new Error(`missing message ${namespace}.${key}`);
        return values ? interpolate(raw, values) : raw;
      };
      t.rich = (key: string, values: Record<string, unknown> = {}) => {
        const raw = table?.[key];
        if (typeof raw !== "string") throw new Error(`missing message ${namespace}.${key}`);
        return renderRich(raw, values);
      };
      return t;
    },
  };
});

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit"]) {
    chain[method] = (...args: unknown[]) => {
      h.calls.push({ method, args });
      return chain;
    };
  }
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
    resolve(h.error ? { data: null, error: h.error } : { data: h.rows, error: null });
  // One stable client, like the real singleton: a new object per call would change the hook's
  // callback identity on every render and refetch forever.
  const client = { from: () => chain };
  return { createClient: () => client };
});

import { GroupActivityFeed } from "@/app/[locale]/dashboard/groups/[id]/_components/activity-log-feed";
import {
  useGroupActivityLog,
  GROUP_ACTIVITY_LIMIT,
} from "@/hooks/group/use-group-activity-log";
const member = (id: string, name: string): Member => ({
  id,
  username: name.toLowerCase(),
  full_name: name,
  display_name: name,
  avatar_url: "",
  profiles: { username: name.toLowerCase(), full_name: name, display_name: name, avatar_url: "" },
});

const row = (action: string, metadata: Record<string, unknown> | null = {}, id = action): ActivityLogRow => ({
  id,
  action,
  metadata,
  created_at: "2026-12-14T10:00:00Z",
  user_id: "u-1",
});

function renderFeed(rows: ActivityLogRow[], extra: Partial<Parameters<typeof GroupActivityFeed>[0]> = {}) {
  return render(
    <GroupActivityFeed
      rows={rows}
      members={[member("u-1", "Kli"), member("u-2", "Sam")]}
      formerMembers={[member("u-3", "Dana")]}
      loading={false}
      failed={false}
      {...extra}
    />
  );
}

beforeEach(() => {
  h.rows = [];
  h.error = null;
  h.calls.length = 0;
  h.locale = "en";
});

afterEach(cleanup);

describe("#265 the group activity list renders what the row says", () => {
  it("renders a known action with its own sentence", () => {
    const { container } = renderFeed([row("expense_added")]);

    expect(container.textContent).toContain("An expense was added");
  });

  it("renders an action the app does not know as a generic line, never as the raw value", () => {
    const { container } = renderFeed([row("some_future_action")]);

    expect(container.textContent).toContain("Group activity was recorded");
    // The assertion that matters: the enum member itself must never reach the screen.
    expect(container.textContent).not.toContain("some_future_action");
  });

  it("names both owners on a transfer, from the row's own metadata", () => {
    const { container } = renderFeed([
      row("ownership_transferred", {
        old_owner_id: "u-1",
        old_owner_username: "kli",
        old_owner_display_name: "Kli",
        new_owner_id: "u-2",
        new_owner_username: "sam",
        new_owner_display_name: "Sam",
      }),
    ]);

    expect(container.textContent).toContain("Kli transferred ownership of the group to Sam");
  });

  it("still names both owners on a row written before the names were in metadata", () => {
    // The shape #264 had at first: ids only. The member lists are the fallback, not the main path.
    const { container } = renderFeed([
      row("ownership_transferred", { old_owner_id: "u-3", new_owner_id: "u-2" }),
    ]);

    expect(container.textContent).toContain("Dana transferred ownership of the group to Sam");
  });

  it("does not invent a name it does not have", () => {
    const { container } = renderFeed([
      row("ownership_transferred", { old_owner_id: "gone", new_owner_id: "also-gone" }),
    ]);

    expect(container.textContent).toContain("Someone transferred ownership of the group to Someone");
  });

  // #450: the row already stores the expense's name and amount, and the feed rendered the generic
  // label for both. Two expenses on the same day were two identical lines.
  it("names the expense and the amount when the row carries them", () => {
    const { container } = renderFeed([
      row("expense_added", { expense_name: "Dinner", amount: 42.5, currency: "USD" }, "a"),
      row("expense_added", { expense_name: "Taxi", amount: 12, currency: "USD" }, "b"),
    ]);

    const lines = [...container.querySelectorAll("li p:first-child")].map((el) => el.textContent);
    expect(lines[0]).toBe('Added "Dinner" for $42.50');
    expect(lines[1]).toBe('Added "Taxi" for $12.00');
    // The assertion the issue is about: the two rows are distinguishable from each other.
    expect(lines[0]).not.toBe(lines[1]);
  });

  it("names the expense and the amount on a deletion, in the row's own currency", () => {
    const { container } = renderFeed([
      row("expense_deleted", { expense_name: "Groceries", amount: 300, currency: "EGP" }),
    ]);

    expect(container.textContent).toContain("Deleted");
    expect(container.textContent).toContain("Groceries");
    // The currency comes from the row, not from a default: EGP is not the app's fallback code, so a
    // sentence that read `$300.00` here would mean the row's currency was ignored.
    expect(container.textContent).toContain("EGP");
    expect(container.textContent).not.toContain("$");
  });

  it("names the old and new currency on a currency change", () => {
    const { container } = renderFeed([
      row("group_updated", { field: "currency", from: "USD", to: "EGP" }),
    ]);

    expect(container.textContent).toContain("Currency changed from USD to EGP");
    expect(container.textContent).not.toContain("The group was updated");
  });

  // #576's UI half: the function writes `group_updated` with `field: 'description'`, and without its
  // own branch the row falls through to "The group was updated" - true, but indistinguishable from
  // any other group edit, which is the one thing an activity log exists to prevent.
  it("gives a description change its own sentence", () => {
    const { container } = renderFeed([
      row("group_updated", { field: "description", from: "Old text", to: "New text" }),
    ]);

    expect(container.textContent).toContain("The group description was updated");
    expect(container.textContent).not.toContain("The group was updated");
  });

  it("says the description was cleared when the row records a removal", () => {
    // Clearing stores NULL, so the row's `to` is JSON null. A row that said "updated" would read as
    // if the group still had a description.
    const { container } = renderFeed([
      row("group_updated", { field: "description", from: "Old text", to: null }),
    ]);

    expect(container.textContent).toContain("The group description was cleared");
  });

  it("says a description change in Arabic too", () => {
    // The branch reads the catalog, not a literal: the Arabic UI must not fall back to the English
    // sentence the way the currency row did before #446.
    h.locale = "ar";
    const { container } = renderFeed([
      row("group_updated", { field: "description", from: "نص قديم", to: "نص جديد" }),
    ]);

    expect(container.textContent).toContain("حُدِّث وصف المجموعة");
  });

  it("keeps the plain label when the row is missing the name or the amount", () => {
    // The two halves of a row that a migration or an older trigger could leave behind. A sentence
    // reading `Added "" for —` is worse than the label it replaced.
    const { container } = renderFeed([
      row("expense_added", { expense_name: "Dinner" }, "no-amount"),
      row("expense_deleted", { amount: 10, currency: "USD" }, "no-name"),
      row("group_updated", { field: "name" }, "other-field"),
    ]);

    const lines = [...container.querySelectorAll("li p:first-child")].map((el) => el.textContent);
    expect(lines).toEqual(["An expense was added", "An expense was deleted", "The group was updated"]);
  });

  it("does not clip the sentence it renders", () => {
    // jsdom has no layout, so this cannot measure pixels; what it can do is refuse the two utilities
    // that made the transfer row clip before the new owner's name at phone width (#265 review). The
    // rendered evidence for the fix is a screenshot at 390px in both locales, not this assertion.
    const { container } = renderFeed([
      row("ownership_transferred", {
        old_owner_display_name: "Dana Ruiz",
        new_owner_display_name: "Kli Mixico",
      }),
    ]);

    const sentence = Array.from(container.querySelectorAll("p")).find((p) =>
      p.textContent?.includes("transferred ownership")
    );
    expect(sentence).toBeDefined();
    expect(sentence?.className).not.toContain("truncate");
    expect(sentence?.className).not.toContain("whitespace-nowrap");
    // The full sentence is present in one node, so wrapping is the only thing layout has to decide.
    expect(sentence?.textContent).toBe(
      "Dana Ruiz transferred ownership of the group to Kli Mixico"
    );
  });

  it("says the group has no activity rather than showing an empty box", () => {
    const { container } = renderFeed([]);

    expect(container.textContent).toContain("Nothing has been recorded in this group yet.");
  });

  it("says the activity could not be loaded when the read is refused", () => {
    // The state every environment is in until #266's grant is applied: the query fails, and that has
    // to read as a sentence rather than as a blank list.
    const { container } = renderFeed([], { failed: true });

    expect(container.textContent).toContain("This group's activity could not be loaded.");
  });
});

describe("#265 the read itself", () => {
  it("asks for this group's rows, newest first, capped", async () => {
    h.rows = [row("group_created")];
    const { result } = renderHook(() => useGroupActivityLog(GROUP));

    await waitFor(() => expect(result.current.loading).toBe(false));

    const byMethod = (m: string) => h.calls.filter((c) => c.method === m);
    expect(byMethod("eq")[0].args).toEqual(["group_id", GROUP]);
    expect(byMethod("order")[0].args).toEqual(["created_at", { ascending: false }]);
    expect(byMethod("limit")[0].args).toEqual([GROUP_ACTIVITY_LIMIT]);
    // The columns the renderer needs, and nothing wider.
    expect(byMethod("select")[0].args[0]).toBe("id, action, metadata, created_at, user_id");
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.failed).toBe(false);
  });

  it("can be asked to read again, which is what the realtime subscription does", async () => {
    // The page wires this into useGroupRealtime: without it a transfer written while the tab is open
    // would only appear after a reload (#265 review).
    const { result } = renderHook(() => useGroupActivityLog(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(h.calls.filter((c) => c.method === "select")).toHaveLength(1);

    h.rows = [row("ownership_transferred", { new_owner_display_name: "Sam" })];
    await result.current.refetch();

    await waitFor(() =>
      expect(h.calls.filter((c) => c.method === "select")).toHaveLength(2)
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
  });

  it("reports a refused read as a failure rather than as an empty group", async () => {
    h.error = { message: "permission denied for table activity_log" };
    const { result } = renderHook(() => useGroupActivityLog(GROUP));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.failed).toBe(true);
    expect(result.current.rows).toEqual([]);
  });
});

// #660: a name carrying a neutral character - `[AUDIT] Dinner` - reaches the layout inside a `<bdi>`, or
// the sentence's own direction decides where the bracket lands. jsdom has no bidi engine, so this holds
// the half a unit test can hold: the element is there, around the user-entered run and nothing else. The
// glyph order is measured in Chromium at this list's width, and the numbers are recorded in the component.
describe("#660 the feed isolates the names it interpolates", () => {
  it("wraps the expense name in a bdi", () => {
    const { container } = renderFeed([
      row("expense_added", { expense_name: "[AUDIT] Dinner", amount: 42.5, currency: "USD" }),
    ]);

    const isolated = [...container.querySelectorAll("bdi")].map((el) => el.textContent);
    expect(isolated).toContain("[AUDIT] Dinner");
    // And the sentence still reads as the catalogue writes it - the tags add an element, not a word.
    expect(container.textContent).toContain('Added "[AUDIT] Dinner" for $42.50');
  });

  it("wraps both names on an ownership transfer", () => {
    const { container } = renderFeed([
      row("ownership_transferred", {
        old_owner_display_name: "[AUDIT] Dinner",
        new_owner_display_name: "Sushi",
      }),
    ]);

    const isolated = [...container.querySelectorAll("bdi")].map((el) => el.textContent);
    expect(isolated).toEqual(["[AUDIT] Dinner", "Sushi"]);
  });

  it("leaves the amount alone, because Intl already isolates it", () => {
    // Measured, not assumed: `formatStoredAmount` goes through `Intl.NumberFormat`, whose output carries
    // its own RLM marks, and the digits and the currency symbol sat in identical positions with and
    // without a `<bdi>` around them. Wrapping it would be an element that buys nothing.
    const { container } = renderFeed([
      row("expense_added", { expense_name: "Dinner", amount: 42.5, currency: "USD" }),
    ]);

    const isolated = [...container.querySelectorAll("bdi")].map((el) => el.textContent);
    expect(isolated).toEqual(["Dinner"]);
    expect(container.textContent).toContain("$42.50");
  });
});

// #112: the figure a row prints is the row's own currency, not the app's default, and a currency with no
// minor unit prints no decimals. The profile log pins the same rule against the same formatter; this is
// the feed's own copy, because the feed is the surface that outlives that page.
describe("#112 the amount is the row's own currency", () => {
  it("prints a yen amount with no decimals and a dinar amount with three", () => {
    const { container } = renderFeed([
      row("expense_added", { expense_name: "Sushi", amount: 1234, currency: "JPY" }, "j"),
      row("expense_added", { expense_name: "Fuel", amount: 1.234, currency: "KWD" }, "k"),
    ]);

    const lines = [...container.querySelectorAll("li p:first-child")].map((el) => el.textContent);
    expect(lines[0]).toContain("¥1,234");
    expect(lines[0]).not.toContain(".00");
    expect(lines[1]).toContain("1.234");
  });

  it("keeps the plain label when the amount cannot be read in its own currency", () => {
    // 12.5 yen is not an amount of yen. The row falls back to the label rather than printing a dash or
    // quietly rounding someone's money.
    const { container } = renderFeed([
      row("expense_added", { expense_name: "Odd", amount: 12.5, currency: "JPY" }),
    ]);

    expect(container.textContent).toContain("An expense was added");
    expect(container.textContent).not.toContain("Odd");
  });
});
