// @vitest-environment jsdom
// Three copy bugs on screens that print the same fact twice, or print a tab's name as the page's
// subtitle. Each test reads the element that carries the fact rather than the whole page, so a
// duplicate elsewhere cannot make it pass.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const state = vi.hoisted(() => ({ locale: "en" }));

vi.mock("next-intl", async () => {
  const actual = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { readFileSync: read } = await import("node:fs");
  const { resolve: res } = await import("node:path");
  const load = (locale: string) =>
    JSON.parse(read(res(process.cwd(), `messages/${locale}.json`), "utf8"));
  return {
    useLocale: () => state.locale,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: state.locale, messages: load(state.locale), namespace }),
  };
});

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/groups",
}));

import { getPageSubtitleKey } from "@/components/layout/header";
import { GroupsBentoGrid } from "@/app/[locale]/dashboard/_components/groups-bento-grid";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#68 the page subtitle describes the page", () => {
  it("gives the groups list its own subtitle, not a tab's name", () => {
    expect(getPageSubtitleKey("/dashboard/groups", "u1")).toBe("groups.subtitle");
  });

  it("gives a group page its own subtitle", () => {
    expect(getPageSubtitleKey("/dashboard/groups/g-1", "u1")).toBe("groupDetail.subtitle");
  });

  it("keeps the create page's subtitle", () => {
    expect(getPageSubtitleKey("/dashboard/groups/new", "u1")).toBe("groups.createTitle");
  });

  it("resolves both new keys in both catalogs, and neither says Members", () => {
    for (const locale of ["en", "ar"]) {
      const catalog = messages(locale);
      const list = catalog.groups.subtitle;
      const detail = catalog.groupDetail.subtitle;
      expect(typeof list).toBe("string");
      expect(typeof detail).toBe("string");
      expect(list).not.toBe(catalog.groupTabs.members);
      expect(detail).not.toBe(catalog.groupTabs.members);
    }
  });
});

describe("#67 the group card says each fact once", () => {
  const group = {
    group_id: "g-1",
    group_name: "Trip",
    currency: "SDG",
    owner_id: "u1",
    created_at: "2026-12-01T00:00:00Z",
    net_balance: -5,
    other_currency_balances: [],
  };

  function renderCard() {
    state.locale = "en";
    const { container } = render(<GroupsBentoGrid groups={[group]} userId="u1" />);
    // Intl puts a no-break space between the code and the digits, so the text is normalised before
    // it is compared against a catalog string.
    return (container.textContent ?? "").replace(/\u00a0/g, " ");
  }

  it("prints the status once, with the subject the reader is owed", () => {
    const text = renderCard();
    const en = messages("en");
    // formatStoredAmount puts the code in the amount, so this is the whole sentence as rendered.
    const status = en.groupsBentoGrid.youOwe.replace("{amount}", "SDG 5.00");

    expect(text.split(status).length - 1).toBe(1);
    // The third-person badge wording ("Owes") is what made the second copy disagree.
    expect(text).not.toContain(en.groupsBentoGrid.owes.replace("{amount}", "SDG 5.00"));
  });

  it("prints the currency badge once", () => {
    // The amount carries the code too, so counting the string would count the balance. The badge is
    // its own element whose whole text is the code; before this fix the footer printed a second one.
    state.locale = "en";
    const { container } = render(<GroupsBentoGrid groups={[group]} userId="u1" />);
    const badges = [...container.querySelectorAll("span")].filter((s) => s.textContent === "SDG");

    expect(badges).toHaveLength(1);
  });
});

describe("#75 the push notification setting has one heading", () => {
  it("does not repeat the title and description in the settings page", () => {
    // The page rendered its own header above the component, and that header always said "inactive"
    // while the component knows whether the subscription is active, blocked or off.
    const page = readFileSync(
      resolve(process.cwd(), "app/[locale]/dashboard/settings/page.tsx"),
      "utf8"
    );
    expect(page).not.toContain("notificationSettings.title");
    expect(page).not.toContain("notificationSettings.inactiveSubtitle");

    const component = readFileSync(resolve(process.cwd(), "components/notification-settings.tsx"), "utf8");
    expect(component).toContain('t("title")');
  });
});
