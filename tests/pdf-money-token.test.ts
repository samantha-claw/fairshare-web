import { expect, it } from "vitest";
import { formatPdfLegacyAmount } from "@/lib/pdf/money-token";

it("uses the same readable LTR money tokens in Arabic PDF totals and rows", () => {
  expect([14, 10, 5, 4, 2, 6.75, 3.25].map((value) => formatPdfLegacyAmount(value, "EUR", "ar")))
    .toEqual(["€14.00", "€10.00", "€5.00", "€4.00", "€2.00", "€6.75", "€3.25"]);
});
