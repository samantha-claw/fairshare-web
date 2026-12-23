// @vitest-environment jsdom
// #503 — the Radix Selects on the groups and friends pages ran LTR in Arabic. `components/ui/select.tsx`
// lays items out with logical utilities (`ps-8 pe-2`, indicator at `start-2`), so the stylesheet
// followed the page, but `Select.Root` takes its direction from Radix's DirectionProvider context,
// which defaults to `ltr`, and nothing in the app provided one. `<html dir="rtl">` does not reach it.
//
// These tests render the real locale layout around a real Select and assert the direction that reaches
// the open menu's DOM. Without the provider the Arabic case comes back `ltr` - which is the shipped
// defect, not a hypothetical.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => {} }),
  usePathname: () => "/ar/dashboard/groups",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => {} }),
  usePathname: () => "/ar/dashboard/groups",
}));

import LocaleLayout from "@/app/[locale]/layout";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function SortSelect() {
  return (
    <Select defaultValue="name" defaultOpen>
      <SelectTrigger>
        <SelectValue placeholder="sort" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="name">الاسم</SelectItem>
        <SelectItem value="activity">النشاط</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** The direction the open menu actually carries, as Radix put it on the DOM. */
function openMenuDir(locale: "ar" | "en"): string | null {
  render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <LocaleLayout params={{ locale }}>
        <div dir={locale === "ar" ? "rtl" : "ltr"}>
          <SortSelect />
        </div>
      </LocaleLayout>
    </NextIntlClientProvider>
  );
  const viewport = document.querySelector("[data-radix-select-viewport]");
  const content = viewport?.closest("[data-radix-popper-content-wrapper]")?.firstElementChild ?? viewport;
  return content?.getAttribute("dir") ?? viewport?.getAttribute("dir") ?? null;
}

// jsdom has no layout: Radix scrolls the active item into view when the menu opens.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => cleanup());

describe("#503 Radix Selects follow the page direction", () => {
  it("gives the select content dir=rtl in Arabic", async () => {
    // The menu mounts on the first render because SelectContent is in the tree; wait for Radix to
    // place it, then read the direction it was given.
    const dir = await waitFor(() => {
      const found = openMenuDir("ar");
      if (!found) throw new Error("the select content never rendered");
      return found;
    });
    expect(dir).toBe("rtl");
  });

  it("leaves it dir=ltr in English", async () => {
    const dir = await waitFor(() => {
      const found = openMenuDir("en");
      if (!found) throw new Error("the select content never rendered");
      return found;
    });
    expect(dir).toBe("ltr");
  });
});
