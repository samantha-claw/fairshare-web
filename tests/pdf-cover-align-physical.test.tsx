// @vitest-environment node
// #541: the cover mark is placed with `alignSelf: rtl ? "flex-end" : "flex-start"`, and that is
// correct only because this renderer resolves align-self PHYSICALLY - it ignores the Page's
// `direction`. The #536 guard asserts the prop's value, not its effect, so an upgrade that changed
// what the value means would move the Arabic mark to the wrong side with every other test green.
//
// The absolute case is the one that matters. Relative comparisons between documents survive a global
// inversion - swap flex-start and flex-end everywhere and both documents still agree with each other
// while the mark has moved to the wrong edge - so the mark's left edge is read out of the render and
// checked against the page the test itself declares. Nothing read back out of the render builds the
// expectation: the numbers come from PAGE_WIDTH, PAGE_HEIGHT and the cover's own COVER metrics, so a
// legitimate change to the layout moves the expectation with it, and an inversion still fails.
//
// #556: PADDING and MARK used to be declared here, at the cover's values, with nothing tying them to
// the cover - change coverHeader.paddingHorizontal in the source and this file stayed green because
// its expectation moved nowhere. They now come from `COVER`, which the stylesheet is built from, and
// the last test below renders the real cover and reads the mark out of that document, so the numbers
// are checked against the thing that uses them.
//
// The coordinate is read by inflating each stream block and taking the first `x 0 m` - the move-to
// that starts the path. Slicing on the stream boundary is what makes it inflate; a naive slice that
// keeps the trailing newline does not.
import { describe, expect, it } from "vitest";
import React from "react";
import { inflateSync } from "node:zlib";
import { Document, Page, Path, Svg, renderToBuffer } from "@react-pdf/renderer";
import { COVER } from "@/lib/pdf/group-report";
import { markLeftEdge as markLeftEdgeInReport, renderReport } from "./pdf-document-streams";

// A4 in points, declared here so the expectation is computed from what the test renders rather than
// from a number read back out of it. The cover's two numbers are the cover's own (#556), not a copy.
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const PADDING = COVER.paddingHorizontal;
const MARK = COVER.markWidth;

function normalize(buffer: Buffer): string {
  return buffer
    .toString("latin1")
    // #634: react-pdf writes each date as its own indirect object - a standalone `(D:20261225045428Z)`
    // that the information dictionary only references as `/CreationDate 12 0 R` - so the two rules
    // below, which expect the date inline after its key, never matched and the timestamp was compared
    // as bytes. This case failed on a change that touched nothing near a PDF, by one second.
    // Normalising the date object itself covers every date the file carries, wherever it is referenced.
    .replace(/\(D:\d{14}[^)]*\)/g, "(D:FIXED)")
    .replace(/\/CreationDate \(D:[^)]*\)/g, "/CreationDate (D:FIXED)")
    .replace(/\/ModDate \(D:[^)]*\)/g, "/ModDate (D:FIXED)")
    .replace(/\/ID \[<[0-9a-fA-F]+> ?<[0-9a-fA-F]+>\]/g, "/ID [<FIXED><FIXED>]");
}

/** The mark's left edge, in points, read from the rendered content stream. */
function markLeftEdge(buffer: Buffer): number {
  let index = 0;
  for (;;) {
    const start = buffer.indexOf("stream", index);
    if (start < 0) break;
    const end = buffer.indexOf("endstream", start);
    if (end < 0) break;

    let dataStart = start + "stream".length;
    if (buffer[dataStart] === 0x0d) dataStart += 1;
    if (buffer[dataStart] === 0x0a) dataStart += 1;

    let text = "";
    try {
      text = inflateSync(buffer.subarray(dataStart, end)).toString("latin1");
    } catch {
      index = end + 1;
      continue;
    }
    const move = text.match(/([\d.]+) 0 m/);
    if (move) return Number(move[1]);
    index = end + 1;
  }
  throw new Error("no content stream carried the mark's path");
}

async function renderMark(direction: "rtl" | "ltr", alignSelf: "flex-end" | "flex-start") {
  return Buffer.from(
    await renderToBuffer(
      <Document>
        <Page size={[PAGE_WIDTH, PAGE_HEIGHT]} style={{ direction, paddingHorizontal: PADDING }}>
          <Svg style={{ width: MARK, height: MARK, alignSelf }} viewBox="0 0 24 24">
            <Path d="M13 2 L4 14 H10 L9 22 L19 10 H13 Z" fill="#FFFFFF" />
          </Svg>
        </Page>
      </Document>
    )
  );
}

const leftEdge = PADDING;
const rightEdge = PAGE_WIDTH - PADDING - MARK;

describe("#541 the cover mark lands on the edge align-self names, physically", () => {
  it("puts flex-start at the padding edge and flex-end at the far edge, under an rtl page", async () => {
    expect(markLeftEdge(await renderMark("rtl", "flex-start"))).toBeCloseTo(leftEdge, 2);
    expect(markLeftEdge(await renderMark("rtl", "flex-end"))).toBeCloseTo(rightEdge, 2);
  });

  it("does the same under an ltr page, because the resolution is physical", async () => {
    expect(markLeftEdge(await renderMark("ltr", "flex-start"))).toBeCloseTo(leftEdge, 2);
    expect(markLeftEdge(await renderMark("ltr", "flex-end"))).toBeCloseTo(rightEdge, 2);
  });

  it("renders the same document the same way, so the comparisons above mean something", async () => {
    expect(normalize(await renderMark("rtl", "flex-end"))).toBe(normalize(await renderMark("rtl", "flex-end")));
  });

  // #556: the synthetic page above pins the renderer. This reads the real cover, so the two numbers
  // are checked against the document that uses them rather than against a page this file built.
  it.each([["en", PADDING], ["ar", PAGE_WIDTH - PADDING - MARK]])(
    "puts the real cover's mark on the edge the cover's numbers name (%s)",
    async (locale, expected) => {
      expect(markLeftEdgeInReport(await renderReport(locale))).toBeCloseTo(expected, 2);
    }
  );
});
