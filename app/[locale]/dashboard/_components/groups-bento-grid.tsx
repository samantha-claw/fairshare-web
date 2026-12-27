"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import { Link } from "@/i18n/navigation";
import { formatStoredAmount } from "@/lib/money";
import { motion } from "framer-motion";
import { useState } from "react";
import { Wallet, Users } from "lucide-react";
import type { GroupBalance } from "@/types/dashboard";
import { useLocale, useTranslations } from "next-intl";
import { groupBadgeLetter } from "@/lib/group-badge";

// ==========================================
// 🧩 TYPES
// ==========================================
interface GroupsBentoGridProps {
  groups: GroupBalance[];
  userId: string | null;
}

// ==========================================
// ⚙️ STATUS COLORS (Original from design)
// ==========================================
const STATUS_COLORS = {
  positive: {
    bg: "bg-emerald-500/10",
    text: "text-emerald-700 dark:text-emerald-400",
    border: "border-emerald-500/30",
  },
  negative: {
    bg: "bg-rose-500/10",
    text: "text-rose-600 dark:text-rose-400",
    border: "border-rose-500/30",
  },
  neutral: {
    bg: "bg-surface-2 dark:bg-gray-800",
    text: "text-text-secondary dark:text-text-tertiary",
    border: "border-border dark:border-gray-700",
  },
};

// ==========================================
// 🎨 GLASS GROUP CARD (Exact design from user's file)
// ==========================================
interface GlassGroupCardProps {
  group: GroupBalance;
  status: keyof typeof STATUS_COLORS;
  isOwner: boolean;
}

/**
 * #76: the cover is decoration, so it carries no alt text and a source that fails to load is
 * replaced rather than left as the browser's broken-image icon. `components/ui/avatar.tsx` already
 * drops a failed source the same way; a card with no cover then looks deliberate.
 */
function GroupCover({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        data-testid="group-cover-placeholder"
        className="h-full w-full bg-gradient-to-br from-surface-2 to-surface"
        aria-hidden
      />
    );
  }
  return (
    <motion.img
      src={src}
      alt=""
      aria-hidden
      data-testid="group-cover"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
    />
  );
}

function GlassGroupCard({ group, status, isOwner }: GlassGroupCardProps) {
  const statusStyle = STATUS_COLORS[status];
  const locale = useLocale();
  const t = useTranslations("groupsBentoGrid");

  // Use Unsplash images for group backgrounds
  const images = [
    "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&q=80",
    "https://images.unsplash.com/photo-1557683316-973673baf926?w=800&q=80",
    "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=800&q=80",
    "https://images.unsplash.com/photo-1579546929518-9e396f3ccac9?w=800&q=80",
    "https://images.unsplash.com/photo-1558591710-4b4a1ae0f04d?w=800&q=80",
    "https://images.unsplash.com/photo-1557682250-33ba708c2713?w=800&q=80",
  ];
  
  const image = images[Math.abs(group.group_id.charCodeAt(0)) % images.length];
  // #67: the card printed the currency here and again beside the created date. One badge is the
  // whole fact, so this is the one that stayed.
  const tags = [group.currency, isOwner ? t("owner") : t("member")];

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      <Link
        href={`/dashboard/groups/${group.group_id}`}
        className="group relative h-full overflow-hidden rounded-2xl border border-border/50 bg-surface/30 backdrop-blur-md transition-all duration-300 hover:border-border-2 hover:shadow-xl hover:shadow-text-primary/10 block"
      >
        {/* Image Section */}
        <div className="relative aspect-[16/9] overflow-hidden">
          <GroupCover src={image} />
          <div className="absolute inset-0 bg-gradient-to-t from-background/80 to-transparent opacity-60 transition-opacity duration-300 group-hover:opacity-40" />
          
          {/* Tags/Badges */}
          <div className="absolute bottom-3 start-3 flex gap-2">
            {tags.map((tag, index) => (
              <span
                key={index}
                className="bg-surface/50 backdrop-blur-sm text-xs font-semibold px-3 py-1 rounded-full text-text-primary hover:bg-surface/80"
              >
                {tag}
              </span>
            ))}
          </div>
          
          {/* Hover Overlay Action */}
          <div className="absolute inset-0 flex items-center justify-center bg-surface/20 backdrop-blur-[2px] opacity-0 transition-opacity duration-300 group-hover:opacity-100">
            <motion.span
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              className="flex items-center gap-2 rounded-full bg-text-primary px-6 py-2.5 text-sm font-medium text-background shadow-lg shadow-text-primary/25"
            >
              <Users className="h-4 w-4" />
              {t("viewGroup")}
            </motion.span>
          </div>
        </div>
        
        {/* Content Section */}
        <div className="flex flex-col gap-4 p-5">
          <div className="space-y-2">
            <h3 className="text-xl font-semibold leading-tight tracking-tight text-text-primary transition-colors group-hover:text-text-primary">
              <bdi>{group.group_name}</bdi>
            </h3>
            
            {/* #67: one status per card. This line is the one that keeps the subject ("You owe"), so
                the badge that repeated it a few lines down - and read "Owes" - is gone, and the colour
                that badge carried is on this line instead. */}
            <p className={`line-clamp-2 text-sm ${group.net_balance !== 0 ? statusStyle.text : "text-text-secondary"}`}>
              {group.net_balance > 0
                ? t("youGetBack", { amount: formatStoredAmount(group.net_balance, group.currency, locale) })
                : group.net_balance < 0
                ? t("youOwe", { amount: formatStoredAmount(Math.abs(group.net_balance), group.currency, locale) })
                : t("settledUp")}
            </p>
          </div>
          
          {/* Footer */}
          <div className="flex items-center justify-between border-t border-border/50 pt-4">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-text-primary/80 to-text-primary flex items-center justify-center text-background font-bold text-sm border border-border/50">
                {groupBadgeLetter(group.group_name)}
              </div>
              <div className="flex flex-col text-xs">
                <span className="font-medium text-text-primary">
                  {t("group")}
                </span>
                <span className="text-text-secondary">
                  {new Date(group.created_at).toLocaleDateString(locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US", {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </div>
            </div>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

// ==========================================
// 🎨 UI RENDER — EMPTY STATE
// ==========================================
function EmptyState() {
  const t = useTranslations("groupsBentoGrid");
  return (
    <div className="rounded-3xl border-2 border-dashed border-border bg-surface-2/30 py-20 text-center">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 200 }}
        className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-text-primary/20 to-text-primary/10 flex items-center justify-center"
      >
        <Wallet className="h-8 w-8 text-text-primary" />
      </motion.div>
      <h4 className="text-lg font-bold text-text-primary">
        {t("emptyTitle")}
      </h4>
      <p className="mx-auto mt-1 max-w-xs text-sm text-text-secondary">
        {t("emptyDescription")}
      </p>
      <Link
        href="/dashboard/groups/new"
        className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-text-primary text-background px-6 py-3 text-sm font-semibold shadow-lg transition-all hover:scale-105"
      >
        {t("createFirst")}
      </Link>
    </div>
  );
}

// ==========================================
// 🎨 UI RENDER — MAIN GRID
// ==========================================
export function GroupsBentoGrid({ groups, userId }: GroupsBentoGridProps) {
  if (groups.length === 0) {
    return <EmptyState />;
  }

  return (
    <div className="grid auto-rows-[minmax(280px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-2">
      {groups.slice(0, 6).map((group) => {
        const status = group.net_balance > 0
          ? "positive"
          : group.net_balance < 0
          ? "negative"
          : "neutral";
        const isOwner = group.owner_id === userId;

        return (
          <GlassGroupCard
            key={group.group_id}
            group={group}
            status={status}
            isOwner={isOwner}
          />
        );
      })}
    </div>
  );
}
