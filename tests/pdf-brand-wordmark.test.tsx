// @vitest-environment node
// #539: on the Arabic cover the letterspaced FAIRSHARE wordmark was drawn in IBM Plex Sans Arabic's
// Latin glyphs, because the RTL page sets that family on the whole Page and every Text inherits it.
// Same word, same letterSpacing, different typeface - and a different advance, because the Arabic
// face's Latin glyphs are not the Latin face's.
//
// The fix names the Latin face on the two wordmark Texts, so both covers draw the same word. This
// reads the real document rather than the source: the wordmark's text block is found by decoding its
// glyph codes as bytes, and a CID-keyed Arabic face emits two-byte codes, which decode to NUL-padded
// text instead of the word - so a wrong face fails here rather than passing.
import { describe, expect, it } from "vitest";
import { renderReport, textBlocks, type TextBlock } from "./pdf-document-streams";

/** The glyph codes read back as bytes: a single-byte Latin face spells the word, a CID face does not. */
const decode = (codes: string[]) => Buffer.from(codes.join(""), "hex").toString("latin1");

const FAIRSHARE = "FAIRSHARE";

/** Every block at a given size whose codes decode to the word. */
function wordmarks(buffer: Buffer, size: number): TextBlock[] {
  return textBlocks(buffer).filter((block) => block.size === size && decode(block.codes) === FAIRSHARE);
}

/** The cover's wordmark: the only 11pt text in the document. */
function coverWordmark(buffer: Buffer): TextBlock {
  const found = wordmarks(buffer, 11);
  expect(found.length, `one 11pt run spelling ${FAIRSHARE}`).toBe(1);
  return found[0];
}

describe("#539 the wordmark is the Latin face on both covers", () => {
  it.each([["en"], ["ar"]])("draws the cover wordmark in the Latin glyphs (%s)", async (locale) => {
    const cover = coverWordmark(await renderReport(locale));
    // Still letterspaced: the fix changes the face, not the tracking.
    expect(cover.spacing.some((gap) => gap < -100), `${locale} wordmark keeps its tracking`).toBe(true);
  });

  it.each([["en"], ["ar"]])("draws the footer wordmark in the Latin glyphs too (%s)", async (locale) => {
    // The footer sits on the same page font, so it had the same cause. It repeats on every page, so
    // this is "at least one", and each one that is found decodes to the word in Latin bytes.
    expect(wordmarks(await renderReport(locale), 7).length).toBeGreaterThanOrEqual(1);
  });

  it("draws the two covers' wordmarks identically, tracking included", async () => {
    // Equal codes are equal letterforms; equal spacing is equal tracking. Comparing the two documents
    // is the assertion that the Arabic cover no longer reads as a different face, and it does not
    // depend on the font resources being numbered the same way in each file.
    const en = coverWordmark(await renderReport("en"));
    const ar = coverWordmark(await renderReport("ar"));
    expect(ar.codes).toEqual(en.codes);
    expect(ar.spacing).toEqual(en.spacing);
  });
});
