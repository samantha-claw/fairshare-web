// @vitest-environment jsdom
// #49: the group page shipped 904 kB of first load because components/export-button.tsx imported
// lib/export.ts at module scope, and lib/export.ts imports @react-pdf/renderer. The renderer is used
// only when someone taps Download.
//
// This test makes that a property rather than a claim: @react-pdf/renderer throws if anything loads
// it, and the button still renders. Put the static import back and the render fails here.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

vi.mock("@react-pdf/renderer", () => {
  throw new Error("react-pdf was loaded eagerly: the PDF engine is back in the route's first load");
});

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

describe("#49 the PDF engine is not in the group page's first load", () => {
  it("renders the export button without loading @react-pdf/renderer", () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ExportButton data={data} />
      </NextIntlClientProvider>
    );

    expect(container.querySelector("button")).toBeTruthy();
  });

  it("has no static import of the PDF module", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "components/export-button.tsx"),
      "utf8"
    );

    // A static import is what put the renderer in the route bundle.
    expect(source).not.toMatch(/^import[^;]*from "@\/lib\/export";/m);
    expect(source).toMatch(/await import\("@\/lib\/export"\)/);
  });
});
