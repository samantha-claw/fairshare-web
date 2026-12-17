import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { GroupReportDocument } from "@/lib/pdf/group-report";

function nodes(element: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(element)) return element.flatMap(nodes);
  if (element === null || typeof element !== "object" || !("props" in element)) return [];
  const node = element as ReactElement<Record<string, unknown>>;
  return [node, ...nodes(node.props.children)];
}

describe("PDF settlement history pagination", () => {
  it.each(["en", "ar"])("keeps the heading with the first card and each card intact (%s)", (locale) => {
    const date = "2026-12-12T12:00:00Z";
    const profile = { display_name: "Sample", username: "sample", avatar_url: "" };
    const settlement = {
      id: "history-fixture", group_id: "group", from_user: "a", to_user: "b",
      amount: 1.25, status: "completed" as const, notes: null, created_at: date,
      created_by: "a", from_profile: profile, to_profile: profile,
    };
    const report = GroupReportDocument({
      locale, group: { id: "group", name: "Fixture", currency: "USD", owner_id: "a", created_at: date },
      members: [], formerMembers: [], expenses: [], currencyBalances: [], plan: [], pendingSettlements: [],
      completedSettlements: [settlement], totalGroupExpensesMinor: 0,
    });
    const all = nodes(report);
    const heading = all.find(({ props }) => props.children === (locale === "ar" ? "التسويات" : "SETTLEMENTS") && props.minPresenceAhead);
    expect(heading?.props.minPresenceAhead).toBeGreaterThanOrEqual(90);
    expect(all.find(({ key }) => key === settlement.id)?.props.wrap).toBe(false);
  });
});
