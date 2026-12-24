// @vitest-environment node
// #541: the cover mark is placed with `alignSelf: rtl ? "flex-end" : "flex-start"`, and that works
// only because this renderer resolves align-self PHYSICALLY - it ignores the Page's `direction`. The
// guard in tests/pdf-report-direction.test.tsx asserts the prop's value, not its effect, so it would
// stay green if an upgrade made align-self direction-aware, and the Arabic cover would quietly put
// the mark on the wrong side.
//
// This pins the assumption rather than the prop. Two one-element documents differ only in the
// direction they declare and the align-self they ask for: under physical resolution they land on
// different edges and the rendered content differs; under logical resolution both land on the same
// physical edge and the content matches - which is the upgrade this test exists to catch.
//
// The bytes are compared after stripping the fields that change per render (creation date, document
// id); without that, two identical documents differ and the comparison would prove nothing. The
// first case below is the control that keeps that normalisation honest.
import { describe, expect, it } from "vitest";
import React from "react";
import { Document, Page, Path, Svg, renderToBuffer } from "@react-pdf/renderer";

function normalize(buffer: Buffer): string {
  return buffer
    .toString("latin1")
    .replace(/\/CreationDate \(D:[^)]*\)/g, "/CreationDate (D:FIXED)")
    .replace(/\/ModDate \(D:[^)]*\)/g, "/ModDate (D:FIXED)")
    .replace(/\/ID \[<[0-9a-fA-F]+> ?<[0-9a-fA-F]+>\]/g, "/ID [<FIXED><FIXED>]");
}

async function renderMark(direction: "rtl" | "ltr", alignSelf: "flex-end" | "flex-start") {
  const buffer = await renderToBuffer(
    <Document>
      <Page size="A4" style={{ direction, paddingHorizontal: 48 }}>
        <Svg style={{ width: 22, height: 22, alignSelf }} viewBox="0 0 24 24">
          <Path d="M13 2 L4 14 H10 L9 22 L19 10 H13 Z" fill="#FFFFFF" />
        </Svg>
      </Page>
    </Document>
  );
  return normalize(Buffer.from(buffer));
}

describe("#541 align-self is resolved physically, which is why the cover names a physical side", () => {
  it("renders the same document the same way, so the comparison below means something", async () => {
    expect(await renderMark("rtl", "flex-end")).toBe(await renderMark("rtl", "flex-end"));
  });

  it("puts flex-end on a different edge from flex-start even under an rtl page", async () => {
    const rtlEnd = await renderMark("rtl", "flex-end");
    const ltrStart = await renderMark("ltr", "flex-start");

    // Equal output would mean both landed on the same physical edge - the direction-aware behaviour
    // that would break the cover's ternary without failing anything else in the suite.
    expect(rtlEnd).not.toBe(ltrStart);
  });
});
