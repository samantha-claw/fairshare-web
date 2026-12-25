"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import { ChevronRight, Settings } from "lucide-react";
import { useTranslations } from "next-intl";

// ==========================================
// 🧩 TYPES
// ==========================================
interface ProfileLinksProps {
  isOwnProfile: boolean;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
/**
 * The card's last row: where the rest of the account lives.
 *
 * #661: the profile used to carry four money cards, a per-group balance list and an embedded activity
 * feed. Those numbers already live where they are actionable - the dashboard carries the totals, each
 * group page owns its own balances, and the activity feed becomes its own destination - so the page
 * links to them instead of recomputing them. A profile that repeats the dashboard is a second place
 * for the same figure to be wrong.
 *
 * A row, not a card of its own: it sits inside the account card, under the fields, in the same
 * grammar - hairline above, action at the end edge.
 */
export function ProfileLinks({ isOwnProfile }: ProfileLinksProps) {
  const t = useTranslations("profile");

  // Account settings is the signed-in user's own destination; another member's profile has nothing
  // to link to here, so the row is absent rather than empty.
  if (!isOwnProfile) return null;

  return (
    <nav aria-label={t("accountSettings")} className="border-t border-border">
      <Link
        href="/dashboard/settings"
        className="flex items-center justify-between gap-3 px-6 py-3.5 transition-colors duration-200 hover:bg-surface-2"
      >
        <span className="flex items-center gap-2 text-sm font-medium text-text-primary">
          <Settings className="h-4 w-4 text-text-secondary" aria-hidden="true" />
          {t("accountSettings")}
        </span>
        <ChevronRight className="h-4 w-4 text-text-tertiary rtl:rotate-180" aria-hidden="true" />
      </Link>
    </nav>
  );
}
