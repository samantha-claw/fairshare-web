// @vitest-environment node
// #541: the cover mark is placed with `alignSelf: rtl ? "flex-end" : "flex-start"`, and that is
// correct only because this renderer resolves align-self PHYSICALLY - it ignores the Page's
// `direction`. The #536 guard asserts the prop's value, not its effect, so an upgrade that made
// align-self direction-aware, or that inverted the two edges, would move the Arabic mark to the wrong
// side with every other test still green.
//
// Two one-element documents that differ only in the direction they declare and the align-self they
// ask for. Reading them against each other pins both halves without hardcoding a coordinate:
//
//   physicality  (rtl, flex-end) and (ltr, flex-start) land on OPPOSITE edges - different content.
//                A direction-aware renderer resolves both to the same physical edge and they match.
//   polarity     (rtl, flex-end) and (ltr, flex-end) land on the SAME edge - identical content,
//                because nothing else in this document depends on direction. An inverted flex-end
//                would send the rtl one to the other side and they would differ.
//
// The bytes are compared after stripping the fields that change per render (creation date, document
// id); without that, two identical documents differ and nothing here would prove anything. The first
// case is the control that keeps that normalisation honest.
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

describe("#541 align-self is resolved physically, and flex-end still means the right edge", () => {
  it("renders the same document the same way, so the comparisons below mean something", async () => {
    expect(await renderMark("rtl", "flex-end")).toBe(await renderMark("rtl", "flex-end"));
  });

  it("puts flex-end on a different edge from flex-start even under an rtl page", async () => {
    // Equal output would mean both landed on the same physical edge - the direction-aware behaviour
    // that would break the cover's ternary without failing anything else in the suite.
    expect(await renderMark("rtl", "flex-end")).not.toBe(await renderMark("ltr", "flex-start"));
  });

  it("puts flex-end on the same edge whichever direction the page declares", async () => {
    // Nothing else in this document depends on direction, so if flex-end means "the right edge" the
    // two agree. If an upgrade inverted the pair, the rtl one would land on the left and these would
    // differ - which is the second way the cover could go wrong while the first case stayed green.
    expect(await renderMark("rtl", "flex-end")).toBe(await renderMark("ltr", "flex-end"));
    expect(await renderMark("rtl", "flex-start")).toBe(await renderMark("ltr", "flex-start"));
  });
});
