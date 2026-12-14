// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

// #24: the sign-in password toggle had no accessible name, so it announced as an unnamed button,
// and it carried tabIndex={-1}, so it could not be reached from the keyboard at all. Both are
// asserted here in both locales, because the label is a translated string and a missing key would
// otherwise surface only to a screen-reader user.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/login",
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ signIn: vi.fn(), loading: false, error: null, clearError: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signInWithOAuth: vi.fn() } }),
}));

import LoginPage from "@/app/[locale]/(auth)/login/page";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#24 sign-in password toggle", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`announces show then hide, and stays keyboard reachable, in ${locale}`, async () => {
      const messages = messagesFor(locale);
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <LoginPage />
        </NextIntlClientProvider>
      );

      const show = messages.auth.login.showPassword;
      const hide = messages.auth.login.hidePassword;
      expect(show).toBeTruthy();
      expect(hide).toBeTruthy();

      const toggle = screen.getByRole("button", { name: show });
      expect(toggle).toHaveProperty("tabIndex", 0);
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(toggle.getAttribute("type")).toBe("button");

      // #158: the name and the pressed state are not the effect. If the input were pinned to
      // type="password", every assertion above would still pass while the toggle did nothing.
      const passwordInput = document.getElementById("password") as HTMLInputElement | null;
      expect(passwordInput).not.toBeNull();
      expect(passwordInput!.type).toBe("password");

      fireEvent.click(toggle);

      expect(passwordInput!.type).toBe("text");

      const toggled = screen.getByRole("button", { name: hide });
      expect(toggled).toBe(toggle);
      expect(toggled.getAttribute("aria-pressed")).toBe("true");
      expect(screen.queryByRole("button", { name: show })).toBeNull();
    });
  }
});
