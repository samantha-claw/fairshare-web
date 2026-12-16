import { JoinRoute } from "@/components/join/join-invite-page";

import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";

export function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  return pageMetadata(params.locale, "join");
}


// Every invite link and QR code in the app points at /join (#45). The route is a thin wrapper: the
// page states and the join flow live in components/join/join-invite-page.tsx.
export default function JoinPage() {
  return <JoinRoute />;
}
