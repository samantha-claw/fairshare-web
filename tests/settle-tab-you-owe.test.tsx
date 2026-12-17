// @vitest-environment jsdom
// #70 - the Settle tab printed the subject and then a fixed verb: "You" followed by "Owes", so the
// first row read "You Owes 120 EGP". The other side of the row reads a name and "Receives", which is
// why nobody noticed the first row was ungrammatical. The overview tab already branched the verb on
// whether the row is the signed-in user; this pins the same rule on the settle plan.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({}),
  usePathname: () => "/",
}));

import { SettleTab } from "@/app/[locale]/dashboard/groups/[id]/_components/settle-tab";
import type { Member } from "@/types/group";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function member(id: string, name: string): Member {
  return {
    id,
    username: id,
    full_name: name,
    display_name: name,
    avatar_url: "",
    profiles: { username: id, full_name: name, display_name: name, avatar_url: "" },
  };
}

function renderTab(currentUser: string, locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <SettleTab
        transfers={[{ from_user: "u1", to_user: "u2", amount: 12000, currency: "EGP" }]}
        members={[member("u1", "Sample"), member("u2", "Nour")]}
        formerMembers={[]}
        pendingSettlements={[]}
        currentUser={currentUser}
        currency="EGP"
        processingSettlementId={null}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onDelete={vi.fn()}
        onSettleUp={vi.fn()}
      />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#70 the settle row's verb", () => {
  it("reads 'You owe' when the payer is the signed-in user", () => {
    renderTab("u1");

    expect(screen.getByText("You owe")).toBeTruthy();
    // The defect, spelled out: the fixed verb is what made the row read "You Owes".
    expect(screen.queryByText("Owes")).toBeNull();
  });

  it("still reads 'Owes' when the payer is someone else", () => {
    renderTab("u2");

    expect(screen.getByText("Owes")).toBeTruthy();
    expect(screen.queryByText("You owe")).toBeNull();
  });

  it("uses the Arabic verb for the signed-in user too, not the third person", () => {
    renderTab("u1", "ar");

    const ar = messages("ar").balances;
    expect(screen.getByText(ar.youOwe)).toBeTruthy();
    expect(screen.queryByText(ar.owes)).toBeNull();
  });
});
