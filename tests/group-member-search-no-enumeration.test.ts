// @vitest-environment node
// #30: the add-member search box queried `public.profiles` directly, with the term interpolated into
// a LIKE pattern and no `is_public` filter, five rows at a time for any signed-in user. `%` and `_`
// therefore acted as wildcards, and the results were never rendered - the modal filters its own
// invitable-friend list. The query is gone, so there is nothing to enumerate and no pattern to
// smuggle; these assertions fail if a direct profile search comes back to this hook.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const READ = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const HOOK = "hooks/group/use-group-members.ts";
const MODAL = "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx";

describe("#30 the member search does not read the user table", () => {
  it("never queries profiles or builds a LIKE pattern in the hook", () => {
    const source = READ(HOOK);
    expect(source).not.toContain('.from("profiles")');
    expect(source).not.toContain(".ilike(");
    expect(source).not.toMatch(/%\$\{/);
  });

  it("does not carry results that nothing renders", () => {
    expect(READ(HOOK)).not.toContain("searchResults");
    expect(READ(MODAL)).not.toContain("searchResults");
  });

  it("keeps the search box, which filters the friend list locally", () => {
    expect(READ(HOOK)).toContain("searchTerm");
    expect(READ(MODAL)).toContain("onSearchTermChange");
  });
});
