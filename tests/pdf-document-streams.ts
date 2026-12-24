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

export async function renderReport(locale: string): Promise<Buffer> {
  registerArabic();
  return Buffer.from(await renderToBuffer(React.createElement(GroupReportDocument, reportProps(locale)) as never));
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
