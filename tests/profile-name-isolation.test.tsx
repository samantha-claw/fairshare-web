// @vitest-environment jsdom
// #660: a Latin name with a bracket in it, in the Arabic profile page, rendered with the bracket at
// the paragraph's side - `[AUDIT] Dinner` read `Dinner [AUDIT]`, and the group row read
// `UI audit 2026-12-12 [AUDIT]`. `[` is neutral, so inside an RTL paragraph it resolves to the
// paragraph's direction and lands in front of the name it belongs to.
//
// The fix is #475's: isolate the run. jsdom has no bidi engine, so what these hold is that each
// user-entered string reaches the layout inside a `<bdi>` - the half a unit test can hold, with the
// glyph order measured in a browser.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "ar",
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

import { ActivityLog } from "@/app/[locale]/dashboard/profile/_components/activity-log";

afterEach(cleanup);

const NAME = "[AUDIT] Dinner";
const GROUP = "[AUDIT] UI audit 2026-12-12";

describe("#660 the profile page isolates the names it shows", () => {
  it("isolates the expense name and the group name in an activity row", () => {
    const { container } = render(
      <ActivityLog
        activities={[
          {
            id: "a1",
            name: NAME,
            amount: 1000,
            created_at: "2026-12-12T10:00:00Z",
            group_name: GROUP,
            group_id: "g1",
            currency: "USD",
            type: "expense",
          },
        ]}
        isOwnProfile
      />
    );
    const bdis = Array.from(container.querySelectorAll("bdi")).map((b) => b.textContent);
    expect(bdis, "the expense name reaches the layout isolated").toContain(NAME);
    expect(bdis, "and so does the group name beside it").toContain(GROUP);
  });
});
