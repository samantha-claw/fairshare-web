// @vitest-environment node
// #679: the group report's layout, read out of the document it draws rather than asserted from props.
//
// Two defects shipped here because a report that produced bytes was treated as a report that was
// correct: the total was drawn past its card's edge, and the cover wordmark was emerald on indigo at
// 2.48:1. Both are read here from the PDF's own content streams - the card's box, the run's position,
// the fills in force - and the text width comes from the renderer's own Helvetica metrics, so neither
// case depends on this file's arithmetic about card widths.
import { describe, expect, it } from "vitest";
import React from "react";
import path from "node:path";
// The renderer's own metric engine, a transitive dependency of @react-pdf/renderer: it carries the
// Helvetica-Bold advance widths the document is laid out with, and it ships no types.
// @ts-expect-error - @react-pdf/pdfkit has no declaration file
import PDFDocument from "@react-pdf/pdfkit";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import { GroupReportDocument } from "@/lib/pdf/group-report";
import { contentStreams } from "./pdf-document-streams";

const DATE = "2026-12-12T12:00:00Z";
const PROFILE = { full_name: "Sample Member", username: "sample", display_name: "Sample", avatar_url: "" };

let registered = false;
function registerArabic() {
  if (registered) return;
  registered = true;
  Font.register({
    family: "IBM Plex Sans Arabic",
    fonts: [
      { src: path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.ttf"), fontWeight: 400 },
      { src: path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Bold.ttf"), fontWeight: 700 },
    ],
  });
}

const baseGroup = { id: "group", name: "Fixture group", currency: "USD", owner_id: "a", created_at: DATE };
const props = (over: Record<string, unknown> = {}) => ({
  locale: "en",
  group: baseGroup,
  members: [
    { id: "a", username: "a", full_name: "Member a", display_name: "Member a", avatar_url: "", profiles: PROFILE },
    { id: "b", username: "b", full_name: "Member b", display_name: "Member b", avatar_url: "", profiles: PROFILE },
  ],
  formerMembers: [],
  expenses: [
    { id: "expense-0", name: "Dinner", amount: 12.5, created_at: DATE, paid_by: "a", category: "food", profiles: PROFILE, expense_splits: [{ user_id: "a", amount: 6.25 }] },
  ],
  currencyBalances: [], plan: [], pendingSettlements: [], completedSettlements: [],
  totalGroupExpensesMinor: 2500, currentUserId: "a", ...over,
});

async function render(over: Record<string, unknown> = {}): Promise<Buffer> {
  registerArabic();
  return Buffer.from(await renderToBuffer(React.createElement(GroupReportDocument, props(over) as never) as never));
}

// ─── reading what the document drew ─────────────────────────────────────────────────────────────

type RGB = [number, number, number];
interface Shape { kind: "shape"; fill: RGB | null; box: [number, number, number, number] }
interface Run { kind: "text"; fill: RGB | null; size: number; text: string; x: number }
type Painted = Shape | Run;

/**
 * Every filled shape and text run in the file, positioned in page space.
 *
 * The streams place each element with a translation (`1 0 0 1 x y cm`) inside `q`/`Q`, so a shape's
 * coordinates are local to the translate in force. Both are carried onto the page here, because a case
 * that compares a run to a card has to compare them in one space - reading the card's local box is how
 * a clipping guard passes while the page clips.
 */
function painted(buffer: Buffer): Painted[] {
  const out: Painted[] = [];
  for (const stream of contentStreams(buffer)) {
    const lines = stream.split("\n");
    let fill: RGB | null = null;
    let tx = 0;
    let ty = 0;
    const stack: [number, number][] = [];
    let points: [number, number][] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line === "q") { stack.push([tx, ty]); continue; }
      if (line === "Q") { [tx, ty] = stack.pop() ?? [0, 0]; continue; }
      const cm = /^([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) cm$/.exec(line);
      if (cm) { tx += Number(cm[5]); ty += Number(cm[6]); continue; }
      const rgb = /^([\d.]+) ([\d.]+) ([\d.]+) (scn|rg)$/.exec(line);
      if (rgb) { fill = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]; continue; }
      const move = /^([\d.-]+) ([\d.-]+) m$/.exec(line);
      if (move) { points.push([Number(move[1]), Number(move[2])]); continue; }
      const lineTo = /^([\d.-]+) ([\d.-]+) l$/.exec(line);
      if (lineTo) { points.push([Number(lineTo[1]), Number(lineTo[2])]); continue; }
      const curve = /^([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) c$/.exec(line);
      if (curve) {
        points.push([Number(curve[1]), Number(curve[2])], [Number(curve[3]), Number(curve[4])], [Number(curve[5]), Number(curve[6])]);
        continue;
      }
      const rect = /^([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re$/.exec(line);
      if (rect) {
        const [x, y, w, h] = [Number(rect[1]), Number(rect[2]), Number(rect[3]), Number(rect[4])];
        points.push([x, y], [x + w, y + h]);
        continue;
      }
      if (line === "f" || line === "f*" || line === "B" || line === "b") {
        if (points.length) {
          const xs = points.map((p) => p[0] + tx);
          const ys = points.map((p) => p[1] + ty);
          out.push({ kind: "shape", fill, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
        }
        points = [];
        continue;
      }
      if (line === "n" || line === "S" || line === "s") { points = []; continue; }
      if (line === "BT") {
        const originX = tx;
        let body = "";
        while (i + 1 < lines.length && lines[i + 1].trim() !== "ET") body += lines[++i] + "\n";
        const size = /\/F\w+ ([\d.]+) Tf/.exec(body);
        const shown = /\[([\s\S]*?)\]\s*TJ/.exec(body);
        const codes = shown ? [...shown[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => m[1]) : [];
        const tm = /1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/.exec(body);
        out.push({
          kind: "text", fill, size: size ? Number(size[1]) : 0,
          text: Buffer.from(codes.join(""), "hex").toString("latin1"),
          x: originX + (tm ? Number(tm[1]) : 0),
        });
      }
    }
  }
  return out;
}

const shapes = (doc: Painted[]): Shape[] => doc.filter((item): item is Shape => item.kind === "shape");
const runs = (doc: Painted[]): Run[] => doc.filter((item): item is Run => item.kind === "text");

/** Intl puts a no-break space between a currency code and the amount; the stream carries it verbatim. */
const norm = (value: string): string => value.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\s+/g, " ").trim();

const isColour = (fill: RGB | null, hex: string): boolean => {
  if (!fill) return false;
  const target: RGB = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
  return fill.every((value, i) => Math.abs(value - target[i]) < 0.02);
};

/** A string's width through the renderer's own Helvetica-Bold metrics at a given size. */
function widthOfBold(text: string, size: number): number {
  const doc = new PDFDocument({}) as unknown as {
    font(name: string): void;
    fontSize(size: number): void;
    widthOfString(text: string): number;
  };
  doc.font("Helvetica-Bold");
  doc.fontSize(size);
  return doc.widthOfString(text);
}

function luminance([r, g, b]: RGB): number {
  const channel = (value: number) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a: RGB, b: RGB): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** The four stat cards, in draw order: the band's background colour, wide enough to be a card. */
function statCards(document: Painted[]): Shape[] {
  return shapes(document)
    .filter((shape) => isColour(shape.fill, "#F8FAFC") && shape.box[2] - shape.box[0] > 100 && shape.box[2] - shape.box[0] < 300)
    .slice(0, 4);
}

function totalRun(document: Painted[], expected: string): Run {
  const run = runs(document).find((item) => item.size === 20 && norm(item.text) === norm(expected));
  if (!run) {
    throw new Error(
      `the document did not draw "${expected}" at 20pt; it drew ` +
        runs(document).filter((r) => r.size === 20).map((r) => JSON.stringify(r.text)).join(", ")
    );
  }
  return run;
}

describe("#679 the report's total is drawn inside its card", () => {
  const cases: [string, string, number, string][] = [
    ["USD", "en", 2500, "$25.00"],
    ["EGP", "en", 123400, "EGP 1,234.00"],
    ["USD", "en", 123456789, "$1,234,567.89"],
  ];

  for (const [currency, locale, minor, expected] of cases) {
    it(`fits ${expected} inside its card (${locale})`, async () => {
      const document = painted(await render({ locale, totalGroupExpensesMinor: minor, group: { ...baseGroup, currency } }));
      const cards = statCards(document);
      expect(cards.length, "the stats band did not draw four cards").toBe(4);
      const run = totalRun(document, expected);
      const width = widthOfBold(run.text, run.size);
      const card = cards.find((c) => run.x >= c.box[0] - 1 && run.x <= c.box[2]);
      expect(card, "the total was not drawn inside any stat card").toBeTruthy();
      const right = (card as Shape).box[2];
      expect(
        run.x + width,
        `${expected} at ${run.size}pt starts at ${run.x.toFixed(2)} and ends at ${(run.x + width).toFixed(2)}, past its card's right edge ${right.toFixed(2)}`
      ).toBeLessThanOrEqual(right);
    });
  }
});

describe("#679 the Arabic report gets the same room", () => {
  it("draws the four cards at the English width and the total as one run inside its card", async () => {
    const englishDoc = painted(await render({ totalGroupExpensesMinor: 123456789 }));
    const english = statCards(englishDoc);
    const document = painted(await render({ locale: "ar", totalGroupExpensesMinor: 123456789 }));
    const cards = statCards(document);
    expect(cards.length, "the Arabic stats band did not draw four cards").toBe(4);
    // The row is the same component in both locales, so a width that fits the English value fits the
    // Arabic one; a card that came out narrower here would be the RTL branch laying it out differently.
    const width = cards[0].box[2] - cards[0].box[0];
    expect(width, "the Arabic card is a different width from the English one").toBeCloseTo(
      english[0].box[2] - english[0].box[0],
      1
    );

    // The total is the longest value drawn at 20pt (the other cards hold a dash, a count and a zero).
    // The Arabic face encodes its glyphs as two-byte codes, so the run is identified by its length
    // rather than by decoding it back to text.
    const at20 = runs(document).filter((run) => run.size === 20);
    const longest = at20.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    const card = cards.find((c) => longest.x >= c.box[0] - 1 && longest.x <= c.box[2]);
    expect(card, "the Arabic total was not drawn inside any stat card").toBeTruthy();
    expect(at20.filter((run) => run.text.length === longest.text.length).length, "the total was split across runs").toBe(1);

    // The card's content box, from its own drawn edge and the inset the value is drawn at. The inset
    // comes from the English card, where the value starts at the card's left edge: in the Arabic card
    // the value starts at the other end, so reading the inset from there would count the value's own
    // width as padding.
    const englishRun = runs(englishDoc).find((run) => run.size === 20 && norm(run.text) === "$1,234,567.89");
    expect(englishRun, "the English total was not drawn").toBeTruthy();
    const inset = englishRun!.x - english[0].box[0];
    const content = width - inset * 2;
    const widest = widthOfBold("EGP 1,234,567.89", longest.size);
    expect(content, `the Arabic card leaves ${content.toFixed(2)}pt for a value that needs ${widest.toFixed(2)}pt`).toBeGreaterThanOrEqual(widest);
  });
});

describe("#679 the cover wordmark is legible on the cover", () => {
  for (const locale of ["en", "ar"]) {
    it(`draws the wordmark at 4.5:1 or better (${locale})`, async () => {
      const document = painted(await render({ locale }));
      const cover = shapes(document).filter((shape) => isColour(shape.fill, "#4F46E5") && shape.box[2] - shape.box[0] > 400);
      expect(cover.length, "the cover's indigo header was not drawn").toBeGreaterThan(0);
      // Two runs carry this word: the cover's at 11pt and the page footer's at 7pt. The defect is the
      // cover's, and the footer sits on white, so the size is what tells them apart.
      const mark = runs(document).find((run) => run.size === 11 && norm(run.text).toUpperCase() === "FAIRSHARE");
      expect(mark, "the cover wordmark was not drawn").toBeTruthy();
      expect(mark!.fill, "the wordmark was drawn with no fill").not.toBeNull();
      const ratio = contrast(mark!.fill as RGB, cover[0].fill as RGB);
      expect(ratio, `the wordmark is ${ratio.toFixed(2)}:1 on its own cover`).toBeGreaterThanOrEqual(4.5);
    });
  }
});
