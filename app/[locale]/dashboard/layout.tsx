// ==========================================
// 📦 IMPORTS
// ==========================================
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { UserProvider } from "@/contexts/user-context";
import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";

export function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  return pageMetadata(params.locale, "dashboard");
}

// ==========================================
// 🧩 TYPES
// ==========================================
interface DashboardLayoutProps {
  children: React.ReactNode;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export default function DashboardLayout({ children }: DashboardLayoutProps) {
  return (
    <UserProvider>
      <DashboardShell>{children}</DashboardShell>
    </UserProvider>
  );
}