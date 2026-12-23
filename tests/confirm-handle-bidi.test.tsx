// @vitest-environment jsdom
// #497 — on the production deployment the Arabic member-removal confirm read
// "إزالة 33 (etuw@) من المجموعة؟": the `@` landed after the handle and the sentence looked wrong at
// the moment a user was confirming a destructive action.
//
// `@` is a neutral character. Between Arabic text and a Latin run it takes the paragraph's
// direction, so in an RTL paragraph it resolves to the trailing side of the handle. The fix is to
// isolate the handle as a left-to-right run, which is what `<bdi dir="ltr">` does in JSX and what
// U+2066 / U+2069 do inside a plain string - and a confirm title is a plain string.
//
// jsdom has no bidi engine, so this cannot compute the glyph order the way a browser does. What it
// asserts is the isolation that decides that order, on the sentence the user actually reads, from the
// real catalogue: the @ and the handle sit inside one isolate, and the parentheses sit outside it.
// The visual order itself was measured in a browser - see the PR for the glyph x positions, with and
// without the isolates.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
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

import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const LRI = "\u2066";
const PDI = "\u2069";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

/** The isolation that makes the `@` stay with the handle: one run, opened before the @, closed after. */
function isolatesHandle(sentence: string): boolean {
  return /\((\u2066)@[^()\u2069]+(\u2069)\)/.test(sentence);
}

function MemberConfirm({
  name,
  handle,
  handleOnly = false,
}: {
  name?: string;
  handle: string;
  handleOnly?: boolean;
}) {
  const tc = useTranslations("confirm");
  const message = handleOnly
    ? tc("removeMemberTitleHandleOnly", { handle })
    : tc("removeMemberTitle", { name: name ?? "", handle });
  return <ConfirmDialog message={message} onConfirm={() => {}} onCancel={() => {}} />;
}

function renderInArabic(props: { name?: string; handle: string; handleOnly?: boolean }) {
  render(
    <NextIntlClientProvider locale="ar" messages={messages("ar")}>
      <MemberConfirm {...props} />
    </NextIntlClientProvider>
  );
  const desc = document.getElementById("confirm-dialog-desc");
  expect(desc).not.toBeNull();
  return desc!.textContent ?? "";
}

afterEach(() => cleanup());

describe("the Arabic member-removal confirm keeps the @ with the handle", () => {
  it("renders the handle inside an LTR isolate, with the parentheses outside it", () => {
    const text = renderInArabic({ name: "33", handle: "etuw" });
    expect(text).toBe(`إزالة 33 (${LRI}@etuw${PDI}) من المجموعة؟`);
    expect(isolatesHandle(text)).toBe(true);
  });

  it("does not render the un-isolated form the deployment showed", () => {
    const text = renderInArabic({ name: "33", handle: "etuw" });
    // On the broken code this is exactly what the dialog said: "(@etuw)", the @ trailing the run.
    expect(text).not.toContain("(@etuw)");
  });

  it("does the same when there is no display name to carry", () => {
    const text = renderInArabic({ handle: "etuw", handleOnly: true });
    expect(text).toBe(`إزالة ${LRI}@etuw${PDI} من المجموعة؟`);
    expect(text).not.toContain("إزالة @etuw ");
  });

  it("the check has teeth: the same sentence without the isolates fails it", () => {
    // If this ever stops being true, the two assertions above pass on the broken string too.
    expect(isolatesHandle("إزالة 33 (@etuw) من المجموعة؟")).toBe(false);
    expect(isolatesHandle(`إزالة 33 (${LRI}@etuw${PDI}) من المجموعة؟`)).toBe(true);
  });
});
