// @vitest-environment jsdom
// #49, the other half: the renderer must still be reachable. The menu's PDF item is what triggers
// the dynamic import, so this asserts the export runs when it is tapped and does not run before.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ exportGroupPDF: vi.fn(async () => {}) }));

vi.mock("@/lib/export", () => ({ exportGroupPDF: h.exportGroupPDF }));

import { ExportButton } from "@/components/export-button";

const messages = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "messages/en.json"), "utf8")
);

const data = {
  group: { id: "g1", name: "Trip", currency: "USD" },
  members: [],
  expenses: [],
  balances: [],
  currencyBalances: null,
  plan: null,
  formerMembers: [],
  pendingSettlements: [],
  completedSettlements: [],
  totalGroupExpensesMinor: 0,
} as unknown as Parameters<typeof ExportButton>[0]["data"];

afterEach(cleanup);

describe("#49 the PDF export still works through the dynamic import", () => {
  it("calls the export only after the PDF item is chosen", async () => {
    const { getAllByRole, container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ExportButton data={data} />
      </NextIntlClientProvider>
    );

    expect(h.exportGroupPDF).not.toHaveBeenCalled();

    fireEvent.click(container.querySelector("button")!);
    const items = getAllByRole("menuitem");
    fireEvent.click(items[0]);

    await waitFor(() => expect(h.exportGroupPDF).toHaveBeenCalledTimes(1));
  });
});
