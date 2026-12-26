// Shared reader for the real report's PDF bytes (#539, #556).
//
// The guards that use this render the actual `GroupReportDocument`, then inflate its content streams
// and read what the renderer actually drew. They do not read a synthetic page the test built itself:
// the numbers a guard needs come from the document, so a change to the document moves them.
import { inflateSync } from "node:zlib";
import path from "node:path";
import React from "react";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import type { Expense, Member } from "@/types/group";
import { GroupReportDocument } from "@/lib/pdf/group-report";

type ReportProps = Parameters<typeof GroupReportDocument>[0];

const DATE = "2026-12-12T12:00:00Z";
const PROFILE = { full_name: "Sample Member", username: "sample", display_name: "Sample", avatar_url: "" };

let registered = false;
/** The Arabic face is registered by lib/export.ts at export time, which a node test never runs. */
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

const members: Member[] = ["a", "b"].map((id) => ({
  id, username: id, full_name: `Member ${id}`, display_name: `Member ${id}`, avatar_url: "", profiles: PROFILE,
}));

/** Two expenses in different categories, so the table has chips to read. */
const expenses: Expense[] = (["food", "transport"] as const).map((category, index) => ({
  id: `expense-${index}`, name: `Expense ${category}`, amount: 12.5 + index, created_at: DATE, paid_by: "a",
  category, profiles: PROFILE, expense_splits: [{ user_id: "a", amount: 6.25 }, { user_id: "b", amount: 6.25 }],
}));

export function reportProps(locale: string): ReportProps {
  return {
    locale,
    group: { id: "group", name: "Fixture group", currency: "USD", owner_id: "a", created_at: DATE },
    members, formerMembers: [], expenses, currencyBalances: [], plan: [],
    pendingSettlements: [], completedSettlements: [], totalGroupExpensesMinor: 2500, currentUserId: "a",
  };
}

export async function renderReport(locale: string, overrides: Partial<ReportProps> = {}): Promise<Buffer> {
  registerArabic();
  const props = { ...reportProps(locale), ...overrides };
  return Buffer.from(await renderToBuffer(React.createElement(GroupReportDocument, props) as never));
}

/** Every inflated content stream in the file, in order. */
export function contentStreams(buffer: Buffer): string[] {
  const binary = buffer.toString("latin1");
  const out: string[] = [];
  const marker = /stream\r?\n/g;
  for (let match = marker.exec(binary); match; match = marker.exec(binary)) {
    const head = binary.slice(Math.max(0, match.index - 300), match.index);
    const length = /\/Length (\d+)/.exec(head);
    if (!length) continue;
    const raw = Buffer.from(binary.slice(match.index + match[0].length, match.index + match[0].length + Number(length[1])), "latin1");
    try {
      out.push(inflateSync(raw).toString("latin1"));
    } catch {
      out.push(raw.toString("latin1"));
    }
  }
  return out;
}

export interface TextBlock {
  /** The font resource the block names, e.g. "F1". */
  font: string;
  size: number;
  /** The glyph codes shown, in order, as the hex the stream carries. */
  codes: string[];
  /** The character-spacing numbers between the codes, which is where letterSpacing lands. */
  spacing: number[];
}

/** Every `BT … ET` text block in the file, with its font, size, codes and spacing. */
export function textBlocks(buffer: Buffer): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const stream of contentStreams(buffer)) {
    for (const block of stream.matchAll(/BT\n([\s\S]*?)\nET/g)) {
      const body = block[1];
      const font = /\/F(\w+) [\d.]+ Tf/.exec(body);
      const size = /\/F\w+ ([\d.]+) Tf/.exec(body);
      const shown = /\[([\s\S]*?)\]\s*TJ/.exec(body);
      if (!font || !size || !shown) continue;
      const codes = [...shown[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => m[1].toLowerCase());
      const spacing = [...shown[1].matchAll(/>\s*(-?[\d.]+)\s*</g)].map((m) => Number(m[1]));
      blocks.push({ font: `F${font[1]}`, size: Number(size[1]), codes, spacing });
    }
  }
  return blocks;
}

/**
 * The cover mark's left edge, in points, read from the real document.
 *
 * The bolt is found by its own path data (`13 2 m`), not by being the first path in the stream: the
 * cover is drawn after the footer, the table borders and the header rectangle, so "the first move-to"
 * would read a border. The translate that places the bolt's coordinate space is the `1 0 0 1 x y cm`
 * immediately before the scale, and its x is the edge.
 */
export function markLeftEdge(buffer: Buffer): number {
  for (const stream of contentStreams(buffer)) {
    const bolt = stream.indexOf("13 2 m");
    if (bolt < 0) continue;
    const before = stream.slice(0, bolt);
    const translates = [...before.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) cm/g)];
    if (translates.length === 0) continue;
    return Number(translates[translates.length - 1][1]);
  }
  throw new Error("no content stream carried the cover mark's path");
}

// ─── what each run says and how wide it draws ──────────────────────────────────────────────────
//
// The Arabic face encodes its glyphs as Identity-H codes, so a run's hex is not its text: `textBlocks`
// alone cannot say which cell a run belongs to, and reading the hex as latin1 turns "EGP 1,234.00" into
// mojibake. These read the file's own ToUnicode CMaps and its own font programs instead of guessing -
// the text is what the document says it drew, and the advance width comes from the same face the
// renderer laid the line out with.

// @ts-expect-error - @react-pdf/pdfkit has no declaration file
import PDFDocument from "@react-pdf/pdfkit";

const ARABIC_REGULAR = path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.ttf");
const ARABIC_BOLD = path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Bold.ttf");

export interface DecodedRun {
  /** The resource the block names, e.g. "F2". */
  font: string;
  /** The face behind it, without the subset prefix, e.g. "Helvetica-Bold". */
  family: string;
  size: number;
  /** Left edge of the run in page space, the translate in force plus the block's own text matrix. */
  x: number;
  y: number;
  text: string;
}

/** Object bodies by number, from the file's own `N 0 obj … endobj` framing. */
function objectBodies(buffer: Buffer): Map<number, string> {
  const binary = buffer.toString("latin1");
  const out = new Map<number, string>();
  for (const match of binary.matchAll(/(\d+) 0 obj\b([\s\S]*?)endobj/g)) out.set(Number(match[1]), match[2]);
  return out;
}

/** One object's inflated stream, or null when it carries none. */
function objectStream(buffer: Buffer, number: number): string | null {
  const binary = buffer.toString("latin1");
  const start = binary.indexOf(`${number} 0 obj`);
  if (start < 0) return null;
  const body = binary.slice(start);
  const head = body.indexOf("stream");
  if (head < 0) return null;
  let from = head + "stream".length;
  if (body[from] === "\r") from++;
  if (body[from] === "\n") from++;
  const length = /\/Length (\d+)/.exec(body.slice(0, head));
  if (!length) return null;
  const raw = Buffer.from(body.slice(from, from + Number(length[1])), "latin1");
  try {
    return inflateSync(raw).toString("latin1");
  } catch {
    return raw.toString("latin1");
  }
}

/** Code -> text, from a ToUnicode CMap's `bfchar` entries. */
function unicodeMap(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(pair[1], 16), String.fromCharCode(parseInt(pair[2].slice(0, 4), 16)));
    }
  }
  return map;
}

/** Each font resource's face and, where the file carries one, its code-to-text map. */
function fontResources(buffer: Buffer): Map<string, { family: string; map: Map<number, string> }> {
  const bodies = objectBodies(buffer);
  const binary = buffer.toString("latin1");
  const numbers = new Map<string, number>();
  for (const resources of binary.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
    for (const entry of resources[1].matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) numbers.set(entry[1], Number(entry[2]));
  }
  const out = new Map<string, { family: string; map: Map<number, string> }>();
  for (const [name, number] of numbers) {
    const body = bodies.get(number) ?? "";
    const toUnicode = /\/ToUnicode (\d+) 0 R/.exec(body);
    const family = /\/BaseFont \/(?:[A-Z]{6}\+)?([A-Za-z-]+)/.exec(body)?.[1] ?? "";
    out.set(name, { family, map: toUnicode ? unicodeMap(objectStream(buffer, Number(toUnicode[1])) ?? "") : new Map() });
  }
  return out;
}

/** Every text run in the file with its decoded text and its page-space left edge. */
export function decodedRuns(buffer: Buffer): DecodedRun[] {
  const fonts = fontResources(buffer);
  const out: DecodedRun[] = [];
  for (const stream of contentStreams(buffer)) {
    const lines = stream.split("\n");
    let tx = 0;
    let ty = 0;
    const stack: [number, number][] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line === "q") { stack.push([tx, ty]); continue; }
      if (line === "Q") { [tx, ty] = stack.pop() ?? [0, 0]; continue; }
      const cm = /^([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) cm$/.exec(line);
      if (cm) { tx += Number(cm[5]); ty += Number(cm[6]); continue; }
      if (line === "BT") {
        const originX = tx;
        const originY = ty;
        let body = "";
        while (i + 1 < lines.length && lines[i + 1].trim() !== "ET") body += lines[++i] + "\n";
        const font = /(\/F\d+) ([\d.]+) Tf/.exec(body);
        const shown = /\[([\s\S]*?)\]\s*TJ/.exec(body);
        if (!font || !shown) continue;
        const resource = font[1].replace("/", "");
        const info = fonts.get(resource);
        const hex = [...shown[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => m[1]).join("");
        let text: string;
        if (info && info.map.size) {
          const codes: number[] = [];
          for (let k = 0; k < hex.length; k += 4) codes.push(parseInt(hex.slice(k, k + 4), 16));
          text = codes.map((code) => info.map.get(code) ?? "").join("");
        } else {
          // A Type1 face with WinAnsi encoding carries its text as plain bytes.
          text = Buffer.from(hex, "hex").toString("latin1");
        }
        const tm = /1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/.exec(body);
        out.push({
          font: resource,
          family: info?.family ?? "",
          size: Number(font[2]),
          x: originX + (tm ? Number(tm[1]) : 0),
          y: originY + (tm ? Number(tm[2]) : 0),
          text,
        });
      }
    }
  }
  return out;
}

/**
 * A string's advance width through the face the run names, at its size.
 *
 * The Arabic runs carry the report's registered TTFs, so those are measured with the same file the
 * renderer embedded; the Latin runs are the built-in Helvetica faces.
 */
export function advanceWidth(family: string, text: string, size: number): number {
  const doc = new PDFDocument({}) as unknown as {
    registerFont(name: string, file: string): void;
    font(name: string): void;
    fontSize(size: number): void;
    widthOfString(text: string): number;
  };
  if (family.startsWith("IBMPlexSansArabic-Bold")) { doc.registerFont("measure", ARABIC_BOLD); doc.font("measure"); }
  else if (family.startsWith("IBMPlexSansArabic")) { doc.registerFont("measure", ARABIC_REGULAR); doc.font("measure"); }
  else doc.font(family || "Helvetica");
  doc.fontSize(size);
  return doc.widthOfString(text);
}
