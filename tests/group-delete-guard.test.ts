// #250 — the app's reading of `P0252`, the code `guard_group_delete` raises when a group still holds
// money. Two things are tested here: that the counts are read exactly or not at all, and that the
// sentence the reader ends up with is real in both catalogs, with the ICU plurals parsed rather than
// trusted.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import {
  GROUP_HOLDS_MONEY_CODE,
  GROUP_SETTLED_MONEY_CODE,
  parseGroupMoneyDetail,
  parseGroupSettledDetail,
} from "@/lib/group-delete-guard";

describe("P0252's DETAIL, as the app reads it", () => {
  it("is the code the migration raises", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20261217220000_guard_group_delete.sql"),
      "utf8"
    );
    // If the database half ever changes the code, this fails here rather than silently in a toast.
    expect(sql).toContain(`ERRCODE = '${GROUP_HOLDS_MONEY_CODE}'`);
  });

  it("reads both counts out of the string the trigger sends", () => {
    expect(parseGroupMoneyDetail("expenses=2 settlements=1")).toEqual({
      expenses: 2,
      settlements: 1,
    });
    expect(parseGroupMoneyDetail("expenses=0 settlements=7")).toEqual({
      expenses: 0,
      settlements: 7,
    });
  });

  it("reads them whatever order, spacing or case they arrive in", () => {
    expect(parseGroupMoneyDetail("  settlements=3   EXPENSES=4 ")).toEqual({
      expenses: 4,
      settlements: 3,
    });
  });

  it("returns null rather than a number it had to guess", () => {
    for (const details of [
      null,
      undefined,
      "",
      "expenses=2",
      "settlements=1",
      "expenses=two settlements=1",
      "expenses=-2 settlements=1",
      "expenses=2.5 settlements=1",
      "expenses=2 settlements=abc",
      `expenses=${"9".repeat(400)} settlements=1`,
      "expenses= settlements=1",
    ]) {
      expect(parseGroupMoneyDetail(details), String(details)).toBeNull();
    }
  });
});

describe("the sentence the reader gets", () => {
  const catalogs = ["en", "ar"] as const;

  const translate = (locale: (typeof catalogs)[number]) => {
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    return createTranslator({ locale, messages });
  };

  it.each(catalogs)("renders the counts in %s, including none", (locale) => {
    const t = translate(locale);
    const none = t("toasts.groupSettings.deleteBlockedByMoney", { expenses: 0, settlements: 0 });
    const one = t("toasts.groupSettings.deleteBlockedByMoney", { expenses: 1, settlements: 1 });
    const many = t("toasts.groupSettings.deleteBlockedByMoney", { expenses: 9, settlements: 4 });

    // The numbers reached the sentence, and the plural branch changed with them.
    expect(none).not.toBe(one);
    expect(one).not.toBe(many);
    expect(many).toContain("9");
    expect(many).toContain("4");
    // Nothing raw leaked through: no placeholder, no SQLSTATE, no database prose.
    expect(none).not.toMatch(/[{}]|P0252|holds money and cannot be deleted/);
    expect(many).not.toMatch(/[{}]|P0252/);
  });

  it.each(catalogs)("advises only what unblocks, in %s, for both refusal sentences", (locale) => {
    const t = translate(locale);
    const sentences = [
      t("toasts.groupSettings.deleteBlockedByMoney", { expenses: 1, settlements: 1 }),
      t("toasts.groupSettings.deleteBlockedByMoneyNoCounts"),
    ];

    for (const sentence of sentences) {
      // Settling does not unblock: `respond_to_settlement` sets the row's status and leaves the row,
      // and `guard_group_delete` counts rows regardless of status. Advising it here sends the reader
      // to a dead end, so the rendered sentence may not say it.
      expect(sentence, locale).not.toMatch(locale === "en" ? /\bsettle\b/i : /سوِّ|سوّ/);
      // What does work, and who can do it: the owner deletes expenses; only the sender can cancel a
      // settlement, and only while it is pending.
      const works = locale === "en"
        ? [/delete the expenses/i, /only be cancelled by the member who sent it/i, /still pending/i]
        : [/احذف المصاريف/, /إلا من العضو الذي أرسلها/, /معلّقة/];
      for (const path of works) expect(sentence, `${locale}: ${path}`).toMatch(path);
    }
  });

  it.each(catalogs)("has a sentence for a refusal whose counts cannot be read in %s", (locale) => {
    const t = translate(locale);
    const sentence = t("toasts.groupSettings.deleteBlockedByMoneyNoCounts");
    expect(sentence.length).toBeGreaterThan(30);
    expect(sentence).not.toMatch(/[{}]|P0252/);
    // It still has to say what is in the way, not just that something failed.
    expect(sentence).not.toBe(t("toasts.groupSettings.deleteFailed"));
  });
});

describe("#477 the settled-money refusal", () => {
  it("reads all three counts out of the real DETAIL string", () => {
    // The exact shape the trigger builds: `settled_settlements=%s expenses=%s settlements=%s`.
    expect(parseGroupSettledDetail("settled_settlements=2 expenses=4 settlements=3")).toEqual({
      settledSettlements: 2,
      expenses: 4,
      settlements: 3,
    });
  });

  it("does not accept the other refusal's detail", () => {
    // A P0252 detail fed to this parser is unreadable, not half-read: the callers branch on SQLSTATE
    // first, and a detail that does not match its code should fall through to the no-counts sentence.
    expect(parseGroupSettledDetail("expenses=9 settlements=3")).toBeNull();
  });

  it("refuses any detail missing one of the three counts", () => {
    expect(parseGroupSettledDetail("settled_settlements=2 expenses=4")).toBeNull();
    expect(parseGroupSettledDetail("settled_settlements=2 settlements=3")).toBeNull();
    expect(parseGroupSettledDetail("")).toBeNull();
  });

  it("refuses a count that is not a plain number", () => {
    expect(parseGroupSettledDetail("settled_settlements=two expenses=4 settlements=3")).toBeNull();
    expect(parseGroupSettledDetail("settled_settlements=2 expenses=4 settlements=3x")).toBeNull();
  });

  it("keeps the two SQLSTATEs distinct", () => {
    // Both refusals come from the same trigger, so a copy-paste that made these equal would send a
    // settled group down the "empty it first" route, which cannot work.
    expect(GROUP_HOLDS_MONEY_CODE).toBe("P0252");
    expect(GROUP_SETTLED_MONEY_CODE).toBe("P0254");
    expect(GROUP_SETTLED_MONEY_CODE).not.toBe(GROUP_HOLDS_MONEY_CODE);
  });
});
