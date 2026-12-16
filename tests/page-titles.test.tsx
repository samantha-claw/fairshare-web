// @vitest-environment jsdom
// #27: every route used to inherit the site default title, so /en, /en/login and /en/register all
// showed "FairShare" in the tab and two open tabs were indistinguishable. Each route now names its
// own, from the `meta` catalog namespace. This pins three things: the copy is locale-correct, no two
// routes share a title, and every route in the list still wires a title (a deleted or renamed layout
// fails here rather than silently falling back to the default).
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The landing and join pages pull the landing components, which reach next-intl's client runtime.
// Stub the same modules the landing tests stub so importing them here does not need a router.
const h = vi.hoisted(() => ({ pathname: "/en" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/i18n/navigation", async () => {
  const { forwardRef } = await import("react");
  return {
    Link: forwardRef<HTMLAnchorElement, React.ComponentPropsWithoutRef<"a">>((props, ref) => (
      <a {...props} ref={ref} />
    )),
    usePathname: () => h.pathname,
  };
});

vi.mock("next-intl/server", () => ({
  getTranslations: async (arg: { locale: string; namespace: string } | string) => {
    const locale = typeof arg === "string" ? "en" : arg.locale;
    const namespace = typeof arg === "string" ? "" : arg.namespace;
    const messages = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8")
    );
    return (key: string) => messages[namespace][key];
  },
}));

import { generateMetadata as landingMeta } from "@/app/[locale]/page";
import { generateMetadata as joinMeta } from "@/app/[locale]/join/page";
import { generateMetadata as dashboardMeta } from "@/app/[locale]/dashboard/layout";
import { generateMetadata as loginMeta } from "@/app/[locale]/(auth)/login/layout";
import { generateMetadata as registerMeta } from "@/app/[locale]/(auth)/register/layout";
import { generateMetadata as forgotMeta } from "@/app/[locale]/(auth)/forgot-password/layout";
import { generateMetadata as friendsMeta } from "@/app/[locale]/dashboard/friends/layout";
import { generateMetadata as addFriendMeta } from "@/app/[locale]/dashboard/friends/add/layout";
import { generateMetadata as groupsMeta } from "@/app/[locale]/dashboard/groups/layout";
import { generateMetadata as newGroupMeta } from "@/app/[locale]/dashboard/groups/new/layout";
import { generateMetadata as groupMeta } from "@/app/[locale]/dashboard/groups/[id]/layout";
import { generateMetadata as notificationsMeta } from "@/app/[locale]/dashboard/notifications/layout";
import { generateMetadata as profileMeta } from "@/app/[locale]/dashboard/profile/layout";
import { generateMetadata as profileByIdMeta } from "@/app/[locale]/dashboard/profile/[id]/layout";
import { generateMetadata as editProfileMeta } from "@/app/[locale]/dashboard/profile/edit/layout";
import { generateMetadata as settingsMeta } from "@/app/[locale]/dashboard/settings/layout";
import { generateMetadata as offlineMeta } from "@/app/[locale]/offline/layout";

const READ = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const ROUTES = [
  ["app/[locale]/page.tsx", "landing", landingMeta],
  ["app/[locale]/join/page.tsx", "join", joinMeta],
  ["app/[locale]/dashboard/layout.tsx", "dashboard", dashboardMeta],
  ["app/[locale]/(auth)/login/layout.tsx", "login", loginMeta],
  ["app/[locale]/(auth)/register/layout.tsx", "register", registerMeta],
  ["app/[locale]/(auth)/forgot-password/layout.tsx", "forgotPassword", forgotMeta],
  ["app/[locale]/dashboard/friends/layout.tsx", "friends", friendsMeta],
  ["app/[locale]/dashboard/friends/add/layout.tsx", "addFriend", addFriendMeta],
  ["app/[locale]/dashboard/groups/layout.tsx", "groups", groupsMeta],
  ["app/[locale]/dashboard/groups/new/layout.tsx", "newGroup", newGroupMeta],
  ["app/[locale]/dashboard/groups/[id]/layout.tsx", "group", groupMeta],
  ["app/[locale]/dashboard/notifications/layout.tsx", "notifications", notificationsMeta],
  ["app/[locale]/dashboard/profile/layout.tsx", "profile", profileMeta],
  ["app/[locale]/dashboard/profile/[id]/layout.tsx", "memberProfile", profileByIdMeta],
  ["app/[locale]/dashboard/profile/edit/layout.tsx", "editProfile", editProfileMeta],
  ["app/[locale]/dashboard/settings/layout.tsx", "settings", settingsMeta],
  ["app/[locale]/offline/layout.tsx", "offline", offlineMeta],
] as const;

describe("#27 a distinct tab title per route", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`gives every route its own ${locale} title`, async () => {
      const titles: string[] = [];
      for (const [, , meta] of ROUTES) {
        const { title } = await meta({ params: { locale } });
        expect(typeof title).toBe("string");
        expect((title as string).length).toBeGreaterThan(0);
        titles.push(title as string);
      }

      // No two routes share a title, or the tab tells you nothing about which page you are on.
      expect(new Set(titles).size).toBe(titles.length);

      // Every route names the product, so a tab is identifiable on its own.
      for (const title of titles) {
        expect(title).toContain(locale === "ar" ? "فير شير" : "FairShare");
      }
    });
  }

  it("writes real Arabic, not the English string copied over", async () => {
    for (const [, , meta] of ROUTES) {
      const { title } = await meta({ params: { locale: "ar" } });
      expect(title as string).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("keeps the wiring on disk, so no route silently falls back to the default", () => {
    for (const [file, key] of ROUTES) {
      const source = READ(file);
      expect(source).toContain("generateMetadata");
      expect(source).toContain(`"${key}"`);
    }
  });
});
