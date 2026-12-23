// @vitest-environment jsdom
// #498 — the group page rendered `<Tabs>` with no `dir`, and the Radix Tabs Root defaults to `ltr`.
// The rendered root was a div with dir="ltr" wrapping the tablist and all six panels, so in Arabic
// the tab strip ran left to right and every panel laid out LTR while the page header above it was
// RTL. Measured on the deployment: the first tab sat at the left edge, and the member cards' names
// sat at the card's left.
//
// This renders the real page with a mocked `get_group_details`, in both locales, and asserts the
// direction the tablist actually inherits - not the prop in the source.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  details: null as Record<string, unknown> | null,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "99999999-8888-7777-6666-555555555555" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: () => {} }),
  usePathname: () => "/ar/dashboard/groups/x",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: () => {} }),
  usePathname: () => "/ar/dashboard/groups/x",
}));

vi.mock("@/lib/supabase/client", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const method of ["select", "eq", "or", "in", "order", "range", "limit", "delete", "update", "insert", "upsert", "single", "maybeSingle"]) {
      c[method] = () => c;
    }
    (c as { then?: unknown }).then = (res: (v: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(res);
    return c;
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    // The page subscribes to realtime group changes; the test only needs the subscription to exist.
    channel: () => {
      const ch: Record<string, unknown> = {};
      ch.on = () => ch;
      ch.subscribe = () => ch;
      ch.unsubscribe = () => ch;
      return ch;
    },
    removeChannel: () => {},
    rpc: async (name: string) =>
      name === "get_group_details" ? { data: h.details, error: null } : { data: [], error: null },
    from: () => chain(),
  };
  return { createClient: () => client };
});

import GroupDetailsPage from "@/app/[locale]/dashboard/groups/[id]/page";
import { ToastProvider } from "@/providers/toast-provider";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const DETAILS = {
  group: { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: "someone-else", created_at: "2026-12-01T00:00:00Z" },
  members: [],
  expenses: [],
  balances: [],
  balances_by_currency: [],
  pending_settlements: [],
  completed_settlements: [],
  invite: null,
};

/** The direction the tablist actually inherits, walking up to the nearest ancestor that sets one. */
function inheritedDir(node: Element | null): string | null {
  let el: Element | null = node;
  while (el) {
    const dir = el.getAttribute("dir");
    if (dir) return dir;
    el = el.parentElement;
  }
  return null;
}

async function renderPage(locale: "ar" | "en") {
  h.details = DETAILS;
  const view = render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <div dir={locale === "ar" ? "rtl" : "ltr"}>
        <ToastProvider>
          <GroupDetailsPage />
        </ToastProvider>
      </div>
    </NextIntlClientProvider>
  );
  const tablist = await waitFor(() => {
    const found = view.container.querySelector('[role="tablist"]');
    if (!found) throw new Error("the tablist never rendered");
    return found as HTMLElement;
  });
  return { view, tablist };
}

afterEach(() => cleanup());

describe("#498 the group page's tab strip follows the page direction", () => {
  it("lays the tab strip out right-to-left in Arabic", async () => {
    const { tablist } = await renderPage("ar");
    expect(inheritedDir(tablist)).toBe("rtl");
  });

  it("leaves it left-to-right in English", async () => {
    const { tablist } = await renderPage("en");
    expect(inheritedDir(tablist)).toBe("ltr");
  });

  it("puts the direction on the Tabs root itself, not on an ancestor that would miss the panels", async () => {
    // The panels are siblings of the tablist under the same root. If the direction came from a
    // wrapper the page already had, the tablist would inherit it and the panels would too - but the
    // fix has to be on the element that owns both, so this pins the nearest dir to the root.
    const { tablist } = await renderPage("ar");
    const root = tablist.closest("[dir]");
    expect(root?.getAttribute("dir")).toBe("rtl");
    expect(tablist.parentElement?.getAttribute("dir")).toBe("rtl");
  });
});
