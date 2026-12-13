import { JoinRoute } from "@/components/join/join-invite-page";

// Every invite link and QR code in the app points at /join (#45). The route is a thin wrapper: the
// page states and the join flow live in components/join/join-invite-page.tsx.
export default function JoinPage() {
  return <JoinRoute />;
}
