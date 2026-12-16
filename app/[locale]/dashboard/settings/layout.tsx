import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/page-metadata";

export function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  return pageMetadata(params.locale, "settings");
}

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
