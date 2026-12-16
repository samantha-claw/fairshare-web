import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/page-metadata";

export function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  return pageMetadata(params.locale, "login");
}

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
