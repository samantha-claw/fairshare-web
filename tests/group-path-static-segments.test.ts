// #477, the routing half: a static route under `groups/` is unreachable while `malformedGroupPath`
// treats its segment as a bad group id, and the middleware rewrites the request to the not-found card
// before the router ever picks the static route. `new` was exempted by name; `archived` was not, so the
// archived page shipped into a 404.
//
// The list of static segments is read from the filesystem here rather than trusted, so adding a third
// static route under `groups/` without exempting it fails this file instead of failing in production.
import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { malformedGroupPath, STATIC_GROUP_SEGMENTS, wellFormedGroupPath } from "@/lib/group-path";

const GROUPS_DIR = path.resolve("app/[locale]/dashboard/groups");

/** Every static segment under `groups/`: directories that are not a dynamic segment. */
function staticSegments(): string[] {
  return readdirSync(GROUPS_DIR)
    .filter((entry) => statSync(path.join(GROUPS_DIR, entry)).isDirectory())
    .filter((entry) => !entry.startsWith("["))
    .sort();
}

describe("#477 every static route under groups/ is exempt from the malformed-id rewrite", () => {
  it("keeps the exemption list equal to the static routes on disk", () => {
    expect(
      [...STATIC_GROUP_SEGMENTS].sort(),
      "a static route under groups/ is not exempt, so the middleware rewrites it to the 404 card"
    ).toEqual(staticSegments());
  });

  for (const segment of staticSegments()) {
    it(`leaves /en/dashboard/groups/${segment} to the router`, () => {
      expect(malformedGroupPath(`/en/dashboard/groups/${segment}`)).toBeNull();
      expect(malformedGroupPath(`/ar/dashboard/groups/${segment}`)).toBeNull();
      expect(wellFormedGroupPath(`/en/dashboard/groups/${segment}`)).toBeNull();
    });
  }

  it("still settles an id that cannot be a group", () => {
    expect(malformedGroupPath("/en/dashboard/groups/not-a-uuid")).toEqual({ locale: "en", id: "not-a-uuid" });
    expect(malformedGroupPath("/en/dashboard/groups/2f8a1c3e-1111-4222-8333-444455556666")).toBeNull();
    expect(malformedGroupPath("/en/dashboard/groups")).toBeNull();
  });
});
