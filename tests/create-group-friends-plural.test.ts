// @vitest-environment node
// The create page's summary line used to build its own sentence out of a bare count and a separate
// noun plural, so the Arabic read "0 صديق سيُضافون" - a singular noun under a plural verb, wrong at
// 0, 1 and 2 and right only for 3 to 10. The whole clause now lives inside the plural categories.
//
// The account has one friend, so zero and two cannot be seen on the page. These assertions read the
// catalogs the page reads, at the counts the screen cannot reach, and pin Western digits in Arabic
// (the app's rule: 123 in both languages).
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import en from "../messages/en.json";
import ar from "../messages/ar.json";

const translator = (locale: "en" | "ar") =>
  createTranslator({ locale, messages: locale === "en" ? en : ar });

const sentence = (locale: "en" | "ar", count: number) =>
  translator(locale)("groups.friendsAdded", { count, countText: String(count) });

describe("the friends summary sentence", () => {
  it("agrees with the count in English", () => {
    expect(sentence("en", 0)).toBe("0 friends will be added automatically.");
    expect(sentence("en", 1)).toBe("1 friend will be added automatically.");
    expect(sentence("en", 2)).toBe("2 friends will be added automatically.");
    expect(sentence("en", 3)).toBe("3 friends will be added automatically.");
    expect(sentence("en", 11)).toBe("11 friends will be added automatically.");
  });

  it("uses the right Arabic form at every category", () => {
    expect(sentence("ar", 0)).toBe("لن يُضاف أي صديق تلقائياً.");
    expect(sentence("ar", 1)).toBe("سيُضاف صديق واحد تلقائياً.");
    expect(sentence("ar", 2)).toBe("سيُضاف صديقان تلقائياً.");
    expect(sentence("ar", 3)).toBe("سيُضاف 3 أصدقاء تلقائياً.");
    expect(sentence("ar", 11)).toBe("سيُضاف 11 صديقاً تلقائياً.");
  });

  it("keeps Western digits in Arabic", () => {
    for (const count of [0, 1, 2, 3, 11]) {
      expect(sentence("ar", count)).not.toMatch(/[\u0660-\u0669]/);
    }
  });

  it("still names the currency the group will be tracked in", () => {
    const prefix = (locale: "en" | "ar") =>
      translator(locale)("groups.summaryNotePrefix", { currency: "USD ($)" });

    expect(prefix("en")).toContain("USD ($)");
    expect(prefix("ar")).toContain("USD ($)");
    expect(prefix("ar")).toMatch(/[\u0600-\u06FF]/);
  });
});
