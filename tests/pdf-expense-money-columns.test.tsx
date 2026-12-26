// @vitest-environment node
// #687: the Arabic report drew the amount and your-share cells as one string.
//
// Both money strings are wider than the columns they sit in, and in the Arabic table the row is
// `row-reverse`, so the amount's overflow runs into the cell beside it instead of into empty space:
// a downloaded page read `EGP 411.33EGP 1,234.00`, two figures with no separator, which reads as one
// number. A clipped figure looks wrong; a concatenated one looks right and is wrong.
//
// The case below reads the two runs out of the document the report actually renders, decodes them
// through the file's own ToUnicode maps, and measures each one with the face the run names - so the
// clearance it asserts is drawn geometry, not this file's arithmetic about column percentages.
import { describe, expect, it } from "vitest";
import { advanceWidth, decodedRuns, renderReport, reportProps } from "./pdf-document-streams";

const DATE = "2026-12-12T12:00:00Z";
const PROFILE = { full_name: "Sample Member", username: "sample", display_name: "Sample", avatar_url: "" };

/** The figures from the downloaded page in the issue: one expense, one share, both wide. */
const expenses = [
  {
    id: "expense-0",
    name: "Dinner",
    amount: 1234.0,
    created_at: DATE,
    paid_by: "b",
    category: "food" as const,
    profiles: PROFILE,
    expense_splits: [{ user_id: "a", amount: 411.33 }],
  },
];

const props = (locale: string) => {
  const base = reportProps(locale);
  return {
    ...base,
    group: { ...base.group, currency: "EGP" },
    expenses,
    currentUserId: "a",
    totalGroupExpensesMinor: 123400,
  };
};

/** Intl separates the currency code from the amount with a no-break space; the stream carries it. */
const norm = (value: string): string => value.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\s+/g, " ").trim();

interface Placed {
  text: string;
  x: number;
  width: number;
  end: number;
}

/**
 * The expense row's two money cells, placed in page space.
 *
 * They are found as the 9pt runs whose text is a currency amount and that share a baseline: the row is
 * the only place in the document where exactly two of them sit side by side. The width comes from the
 * run's own face, because the Arabic table draws them in IBM Plex Sans Arabic and the English one in
 * Helvetica, and the two faces do not agree on how wide the same string is.
 */
async function moneyCells(locale: string): Promise<Placed[]> {
  const document = decodedRuns(await renderReport(locale, props(locale)));
  const money = document.filter((run) => run.size === 9 && /^EGP\s/.test(norm(run.text)));
  const byBaseline = new Map<number, typeof money>();
  for (const run of money) {
    const key = Math.round(run.y * 100) / 100;
    byBaseline.set(key, [...(byBaseline.get(key) ?? []), run]);
  }
  const row = [...byBaseline.values()].find((runs) => runs.length === 2);
  if (!row) throw new Error(`the expense row did not draw two money runs; the page drew ${money.length} in ${byBaseline.size} baselines`);
  return row
    .map((run) => {
      const text = norm(run.text);
      const width = advanceWidth(run.family, text, run.size);
      return { text, x: run.x, width, end: run.x + width };
    })
    .sort((a, b) => a.x - b.x);
}

describe("#687 the two money columns are two strings", () => {
  for (const locale of ["ar", "en"]) {
    it(`draws the amount and the share apart with a gap between them (${locale})`, async () => {
      const cells = await moneyCells(locale);
      const texts = cells.map((cell) => cell.text).sort();
      expect(texts, "the row did not draw the amount and the share").toEqual(["EGP 1,234.00", "EGP 411.33"]);

      const [left, right] = cells;
      // A gap of zero is the defect, not a near miss: two money strings drawn edge to edge read as a
      // single figure, which is what the downloaded page showed. Two points is the smallest clearance
      // that still reads as two cells at 9pt, and it is the margin this case holds the layout to.
      expect(
        right.x - left.end,
        `${left.text} ends at ${left.end.toFixed(2)} and ${right.text} starts at ${right.x.toFixed(2)}`
      ).toBeGreaterThanOrEqual(2);
    });
  }
});
