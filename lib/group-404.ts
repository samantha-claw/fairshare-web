import type { NextResponse } from "next/server";

// #460 — the malformed-group-id 404 and the card it renders.
//
// A rewrite carrying `status: 404` is answered by the not-found boundary, not by the route it
// rewrote to: measured on a0bd18e, /ar/dashboard/groups/nope answered 404 with the generic "Page not
// found" card and a link to the marketing home page. So the card cannot come from a route the
// rewrite names; it comes from the boundary, told which card to render.
//
// The telling uses Next's own request-header override protocol - `x-middleware-override-headers`
// naming the headers, `x-middleware-request-<name>` carrying each value - which is the same channel
// next-intl uses to pass the locale. Writing the bare header instead would set it on a response
// nobody reads it from.

/** The header the boundary reads, as the render sees it after the override is applied. */
export const GROUP_NOT_FOUND_HEADER = "x-fairshare-group-404";

/** The value it carries. A value rather than a flag, so a later variant can name itself. */
export const GROUP_NOT_FOUND_MARKER = "group";

const OVERRIDE_HEADERS = "x-middleware-override-headers";
const OVERRIDE_PREFIX = "x-middleware-request-";

export type NotFoundVariant = "group" | "page";

/**
 * Which card the boundary renders. Anything but the marker is the generic page, so an absent, empty
 * or unexpected header can only ever fall back to the copy that was already there.
 */
export function notFoundVariant(marker: string | null | undefined): NotFoundVariant {
  return marker === GROUP_NOT_FOUND_MARKER ? "group" : "page";
}

/**
 * Mark a rewrite so the boundary renders the group card, keeping whatever overrides the response
 * already carries - next-intl's locale among them - rather than replacing them.
 */
export function markGroupNotFound<T extends NextResponse>(response: T): T {
  const names = new Set(
    (response.headers.get(OVERRIDE_HEADERS) ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
  );
  names.add(GROUP_NOT_FOUND_HEADER);
  response.headers.set(OVERRIDE_HEADERS, [...names].join(","));
  response.headers.set(`${OVERRIDE_PREFIX}${GROUP_NOT_FOUND_HEADER}`, GROUP_NOT_FOUND_MARKER);
  return response;
}
