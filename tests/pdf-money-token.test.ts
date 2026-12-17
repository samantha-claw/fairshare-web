import { expect, it } from "vitest";
import { formatPdfAmount, formatPdfStoredAmount } from "@/lib/pdf/money-token";

it("uses the same readable LTR money tokens in Arabic PDF totals and rows", () => {
  // Minor units in: 1400 cents is 14.00 EUR.
  expect([1400, 1000, 500, 400, 200, 675, 325].map((value) => formatPdfAmount(value, "EUR", "ar")))
    .toEqual(["€14.00", "€10.00", "€5.00", "€4.00", "€2.00", "€6.75", "€3.25"]);
});

it("takes the digits from the currency rather than a fixed two (#112)", () => {
  expect(formatPdfAmount(1234, "JPY", "en")).toBe("\u00a51,234");
  expect(formatPdfAmount(1234, "JPY", "en")).not.toContain(".");
  expect(formatPdfAmount(1234, "KWD", "en").replace(/\u00a0/g, " ")).toBe("KWD 1.234");
});

it("formats a stored amount, and shows a dash for one that is not an amount of that currency", () => {
  expect(formatPdfStoredAmount(12.34, "USD", "en")).toBe("$12.34");
  expect(formatPdfStoredAmount(2000.5, "JPY", "en")).toBe("\u2014");
  expect(formatPdfStoredAmount(null, "USD", "en")).toBe("\u2014");
});
