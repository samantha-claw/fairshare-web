"use client";

import { useEffect, useState, useCallback, type ReactNode } from "react";
import { useRouter } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { MobileNav } from "./mobile-nav";
import { Spinner } from "@/components/ui/spinner";
import { AccountUsernameNotice } from "./username-notice";

interface DashboardShellProps {
  children: ReactNode;
}

interface UserProfile {
  id: string;
  display_name: string;
  avatar_url: string;
  username: string;
}

function ShellSkeleton() {
  const tCommon = useTranslations("common");
  return (
    <div className="flex min-h-screen w-full items-center justify-center overflow-hidden bg-surface">
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-text-primary shadow-lg">
          <span className="text-lg font-black text-surface">F</span>
        </div>
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <Spinner className="h-4 w-4" />
          {tCommon("loading")}
        </div>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: DashboardShellProps) {
  const router = useRouter();
  const supabase = createClient();
  const tCommon = useTranslations("common");
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile>({
    id: "",
    display_name: "",
    avatar_url: "",
    username: "",
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  /* ── Auth + Profile Fetch ────────────────────────── */
  const initialize = useCallback(async () => {
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (!user || authError) {
        router.replace("/login");
        return;
      }

      const { data: profileData } = await supabase
        .from("profiles")
        .select("display_name, avatar_url, username")
        .eq("id", user.id)
        .single();

      if (profileData) {
        setProfile({
          id: user.id,
          display_name: profileData.display_name || tCommon("someone"),
          avatar_url: profileData.avatar_url || "",
          username: profileData.username || "",
        });
      }
    } catch (err) {
      console.error("Shell init error:", err);
    } finally {
      setLoading(false);
    }
  }, [supabase, router]);

  useEffect(() => {
    initialize();
  }, [initialize]);

  /* ── Auth State Listener ─────────────────────────── */
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      if (!session) {
        router.replace("/login");
      }
    });

    return () => subscription.unsubscribe();
  }, [supabase, router]);

  /* ── Sign Out ────────────────────────────────────── */
  async function handleSignOut() {
    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.error("Error signing out:", error);
    } finally {
      window.location.href = "/login";
    }
  }

  /* ── Loading State ───────────────────────────────── */
  if (loading) return <ShellSkeleton />;

  return (
    <div className="min-h-screen bg-surface text-text-primary flex antialiased transition-colors duration-200">
      {/* ── Desktop Sidebar ──
          The sidebar is a column of the screen, not of the page: it is pinned to the top and given a
          viewport height so it ends at the fold while the document keeps scrolling under it. Without
          the height the flex row stretched it to the whole page, so a long dashboard pushed the
          sign-out and language controls far below the fold. `md:` only - the mobile overlay below
          already sizes itself against `inset-y-0`. */}
      <div className="hidden md:flex md:flex-shrink-0 p-3 md:sticky md:top-0 md:h-screen">
        <Sidebar
          displayName={profile.display_name}
          avatarUrl={profile.avatar_url}
          onSignOut={handleSignOut}
        />
      </div>

      {/* ── Mobile Sidebar Overlay ── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="absolute inset-y-0 start-0 w-72 animate-fade-in">
            <Sidebar
              displayName={profile.display_name}
              avatarUrl={profile.avatar_url}
              onSignOut={handleSignOut}
              isMobile
            />
          </div>
        </div>
      )}

      {/* ── Main ── */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header
          displayName={profile.display_name}
          avatarUrl={profile.avatar_url}
          userId={profile.id}
          onMobileMenuToggle={() => setMobileMenuOpen((v) => !v)}
        />
        {/* #101: reserve the mobile bottom nav once here, so no page has to guess its own offset.
            The bar sits 1rem above the bottom and is about 59px tall, so 6.75rem clears it with a
            little room, plus the iOS home-indicator inset where there is one. */}
        <div className="flex-1 overflow-y-auto pb-[calc(6.75rem_+_env(safe-area-inset-bottom))] md:pb-0">
          {profile.id && profile.username && (
            <AccountUsernameNotice key={profile.id} userId={profile.id} assigned={profile.username} />
          )}
          {children}
        </div>
      </main>

      {/* ── Mobile Bottom Nav ── */}
      <MobileNav />
    </div>
  );
}
