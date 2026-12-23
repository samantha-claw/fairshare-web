// @vitest-environment node
// #460 — the Arabic half of the 404 fix, held at the level it broke.
//
// The rewrite replaces next-intl's response, and with it the request-header overrides and the locale
// cookie that tell the renderer which locale it is rendering. Without the copy, /ar/... answered 404
// with lang="en" dir="ltr" and the English card, and every unit test in the suite stayed green - only
// the Arabic wire check in the Build job noticed. These tests are the local half of that: they fail
// when either copy loop is deleted.
import { describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import { carryLocaleOnto } from "@/lib/middleware-locale-carry";

/** What next-intl's middleware returns for an /ar request, as far as the rewrite can see it. */
function intlResponseForArabic(): NextResponse {
  const response = NextResponse.next();
  response.headers.set("x-middleware-override-headers", "x-next-intl-locale");
  response.headers.set("x-middleware-request-x-next-intl-locale", "ar");
  response.headers.set("vary", "Accept-Language");
  // Anything that is not part of the locale contract must stay where it was: the rewrite has its own
  // content type and copying the source's would describe a response that is not being sent.
  response.headers.set("content-type", "text/html; charset=utf-8");
  response.cookies.set({ name: "NEXT_LOCALE", value: "ar", path: "/" });
  return response;
}

function rewriteFor(): NextResponse {
  return NextResponse.rewrite(new URL("https://app.example/ar/group-not-found"), { status: 404 });
}

describe("#460 the 404 rewrite keeps the locale next-intl resolved", () => {
  it("keeps the status it was created with", () => {
    const carried = carryLocaleOnto(rewriteFor(), intlResponseForArabic());

    expect(carried.status).toBe(404);
  });

  it("carries the request-header overrides that name the locale", () => {
    const carried = carryLocaleOnto(rewriteFor(), intlResponseForArabic());

    // Without these two the card renders in the default locale under /ar: the first tells the
    // renderer which headers to override, the second is the locale itself.
    expect(carried.headers.get("x-middleware-override-headers")).toBe("x-next-intl-locale");
    expect(carried.headers.get("x-middleware-request-x-next-intl-locale")).toBe("ar");
  });

  it("carries the locale cookie and the vary it was negotiated with", () => {
    const carried = carryLocaleOnto(rewriteFor(), intlResponseForArabic());

    expect(carried.cookies.get("NEXT_LOCALE")?.value).toBe("ar");
    expect(carried.headers.get("vary")).toBe("Accept-Language");
  });

  it("copies nothing else, and returns the rewrite rather than a new response", () => {
    const rewrite = rewriteFor();
    const carried = carryLocaleOnto(rewrite, intlResponseForArabic());

    expect(carried).toBe(rewrite);
    expect(carried.headers.get("content-type")).toBeNull();
  });

  it("is harmless when the intl response carries no locale at all", () => {
    const rewrite = rewriteFor();
    const carried = carryLocaleOnto(rewrite, NextResponse.next());

    expect(carried.status).toBe(404);
    expect(carried.headers.get("x-middleware-override-headers")).toBeNull();
  });
});
