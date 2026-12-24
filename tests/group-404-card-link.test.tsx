// @vitest-environment node
// #460: the card a group 404 renders, and where its way out points.
//
// Two things have to hold together for a mistyped group URL: the layout's read decides the status
// (tests/group-page-not-found.test.tsx), and the not-found boundary has to know this was a group
// path so it offers the user their groups rather than the marketing home. The boundary learns that
// from the request header middleware sets, so this file renders the real boundary with the header
// present and absent and names the destination in each case - the link is the part that would
// regress silently, because a card that says "group not found" with a link to "/" still reads
// correctly until someone clicks it.
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";

let marker: string | null = null;

vi.mock("next/headers", () => ({
  headers: () => {
    const headers = new Headers();
    if (marker) headers.set("x-fairshare-group-404", marker);
    return headers;
  },
}));

vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import NotFound from "@/app/not-found";

function nodes(element: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(element)) return element.flatMap(nodes);
  if (element === null || typeof element !== "object" || !("props" in element)) return [];
  const node = element as ReactElement<Record<string, unknown>>;
  return [node, ...nodes(node.props.children)];
}

async function linksRenderedWith(value: string | null): Promise<string[]> {
  marker = value;
  const ui = await NotFound();
  return nodes(ui)
    .map((node) => node.props?.href)
    .filter((href): href is string => typeof href === "string");
}

describe("#460 a group 404 offers the user their groups, not the marketing home", () => {
  it("links back to the groups list when middleware marked the request as a group path", async () => {
    expect(await linksRenderedWith("group")).toContain("/dashboard/groups");
  });

  it("links home for every other 404, so an unrelated missing page is unchanged", async () => {
    const links = await linksRenderedWith(null);
    expect(links).toContain("/");
    expect(links).not.toContain("/dashboard/groups");
  });
});

// The boundary renders the group card only because middleware marked the request, so the mark has to
// be set on the path a real group lives at - not only on the malformed one the rewrite handles. The
// wiring inside middleware.ts is asserted from source for the reason
// tests/middleware-locale-routing-only.test.ts records: importing it pulls next-intl's ESM build,
// which does not resolve under vitest.
describe("#460 middleware marks a well-formed group path for the boundary", () => {
  it("marks the path a group actually lives at, not just the malformed one", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "middleware.ts"), "utf8");
    expect(source).toMatch(/wellFormedGroupPath\(request\.nextUrl\.pathname\)/);
    expect(source).toMatch(/markGroupNotFound\(intlResponse\)/);
  });
});
