import type { Metadata } from "next";
import { DirectionProvider } from "@/components/direction-provider";
import { directionFor } from "@/lib/direction";

export async function generateMetadata({ params: { locale } }: { params: { locale: string } }): Promise<Metadata> {
  return {
    title: locale === "ar" ? "فير شير" : "FairShare",
    description: locale === "ar" ? "أداة بسيطة لتقسيم المصروفات مع الأصدقاء" : "Financial collaboration made simple",
    manifest: "/manifest.json",
    icons: {
      apple: "/apple-icon.png",
    },
  };
}

export default function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { locale: string };
}) {
  // #503: Radix primitives that take a direction default to `ltr` and read it from this provider,
  // not from the `dir` attribute on `<html>`. Without it every Radix Select ran LTR in Arabic while
  // its own stylesheet followed the page - the item text and the check indicator landed on opposite
  // sides, and the arrow keys moved the highlight the wrong way. One provider here is the fix for
  // every Select, including the next one; a `dir` prop per root would have to be remembered.
  const dir = directionFor(params.locale);
  return <DirectionProvider dir={dir}>{children}</DirectionProvider>;
}
