"use client";

import { usePathname } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { LayoutDashboard, Users, FolderOpen, Archive, Settings, LogOut, Sun, Moon, User, Bell, Activity } from "lucide-react";
import { useTheme } from "@/providers/theme-provider";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

interface SidebarProps {
  displayName: string;
  avatarUrl: string;
  onSignOut: () => void;
  isMobile?: boolean;
}

const NAV_ITEMS = [
  { label: "Dashboard", translationKey: "sidebar.dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Groups", translationKey: "sidebar.groups", href: "/dashboard/groups", icon: FolderOpen },
  // #477: the archive is a destination of its own, next to the groups it holds. Without it the page
  // was reachable only by typing the URL, which is the dead end the issue exists to end - the groups
  // list links there too, but a reader who is not on that screen has no route.
  { label: "Archived", translationKey: "sidebar.archived", href: "/dashboard/groups/archived", icon: Archive },
  { label: "Friends", translationKey: "sidebar.friends", href: "/dashboard/friends", icon: Users },
  // #662: activity is its own destination, after Friends - the room's instruction, and the profile
  // page stopped rendering an embedded feed in #663 for the same reason.
  { label: "Activity", translationKey: "sidebar.activity", href: "/dashboard/activity", icon: Activity },
  { label: "Notifications", translationKey: "sidebar.notifications", href: "/dashboard/notifications", icon: Bell },
  { label: "Settings", translationKey: "sidebar.settings", href: "/dashboard/settings", icon: Settings },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname.startsWith(href);
}

// `avatarUrl` is part of the props the shell passes but the sidebar renders initials, not the picture.
// It stays in `SidebarProps` so callers keep one shape; it is not destructured because nothing here uses it.
export function Sidebar({ displayName, onSignOut, isMobile = false }: SidebarProps) {
  const pathname = usePathname();
  const { isDark, toggle } = useTheme();
  const t = useTranslations();

  // The one destination the current path belongs to: the longest of the entries it matches.
  const activeHref = NAV_ITEMS.filter((item) => isActive(pathname, item.href)).sort(
    (a, b) => b.href.length - a.href.length
  )[0]?.href;

  return (
    <aside
      className={
        isMobile
          ? "flex h-full w-full flex-col bg-sidebar-bg px-4 py-6"
          : "hidden md:flex w-60 flex-shrink-0 flex-col justify-between rounded-2xl px-4 py-6 bg-sidebar-bg border border-sidebar-border md:h-full md:min-h-0 md:overflow-y-auto"
      }
    >
      {/* ── Logo ── */}
      <div>
        <Link href="/dashboard" className="flex items-center gap-3 px-2 mb-8">
          <div className="w-8 h-8 rounded-lg bg-sidebar-logo-bg flex items-center justify-center border border-sidebar-border">
            <span className="text-xs font-black text-sidebar-logo-text">FS</span>
          </div>
          <span className="font-bold text-base tracking-tight text-sidebar-active">
            {t('common.appName')}
          </span>
        </Link>

        {/* ── Nav ── */}
        <nav className="space-y-0.5">
          {NAV_ITEMS.map(({ translationKey, href, icon: Icon }) => {
            // #477: the archive lives under /dashboard/groups, so a plain `startsWith` lights the
            // Groups entry on the archive page as well. The longest matching destination wins, which
            // is the one the reader is actually on.
            const active = href === activeHref;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? "bg-sidebar-hover text-sidebar-active"
                    : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-active"
                }`}
              >
                <Icon className="h-4 w-4 flex-shrink-0" />
                {t(translationKey)}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* ── Bottom ── */}
      <div className="space-y-1">
        {/* Profile link */}
        <Link
          href="/dashboard/profile"
          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
            isActive(pathname, "/dashboard/profile")
              ? "bg-sidebar-hover text-sidebar-active"
              : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-active"
          }`}
        >
          <User className="h-4 w-4 flex-shrink-0" />
          <span className="truncate"><bdi>{displayName || t('common.profile')}</bdi></span>
        </Link>

        {/* Language Switcher */}
        {/* #525: the switcher's own locale colour is a `dark:` variant, which the cascade puts after every
            plain utility - so a plain `text-sidebar-text` here loses to it in dark mode while winning in
            light, and the item changed colour with the theme. The sidebar owns this colour, so it says so. */}
        <LanguageSwitcher className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-text! hover:bg-sidebar-hover hover:text-sidebar-active! transition-colors" />

        {/* Theme toggle */}
        <button
          onClick={toggle}
          className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-active transition-colors"
        >
          {isDark ? (
            <Sun className="h-4 w-4 flex-shrink-0" />
          ) : (
            <Moon className="h-4 w-4 flex-shrink-0" />
          )}
          {isDark ? t('common.lightMode') : t('common.darkMode')}
        </button>

        {/* Sign out */}
        <button
          onClick={onSignOut}
          className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-text hover:bg-negative-bg hover:text-negative transition-colors"
        >
          <LogOut className="h-4 w-4 flex-shrink-0" />
          {t('sidebar.signOut')}
        </button>
      </div>
    </aside>
  );
}
