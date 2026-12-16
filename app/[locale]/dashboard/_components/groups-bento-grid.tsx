"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import { formatStoredAmount } from "@/lib/money";
import { motion } from "framer-motion";
import { TrendingUp, TrendingDown, Wallet, Users, Clock } from "lucide-react";
import type { GroupBalance } from "@/types/dashboard";
import { useLocale, useTranslations } from "next-intl";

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
    text: "text-emerald-600 dark:text-emerald-400",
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
  isFeatured?: boolean;
  isOwner: boolean;
}

function GlassGroupCard({ group, status, isFeatured, isOwner }: GlassGroupCardProps) {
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
  const tags = [group.currency, isOwner ? t("owner") : t("member")];

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className={isFeatured ? "sm:col-span-2" : ""}
    >
      <Link
        href={`/dashboard/groups/${group.group_id}`}
        className="group relative h-full overflow-hidden rounded-2xl border border-border/50 bg-card/30 backdrop-blur-md transition-all duration-300 hover:border-border-2 hover:shadow-xl hover:shadow-primary/10 block"
      >
        {/* Image Section */}
        <div className="relative aspect-[16/9] overflow-hidden">
          <motion.img
            src={image}
            alt={group.group_name}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background/80 to-transparent opacity-60 transition-opacity duration-300 group-hover:opacity-40" />
          
          {/* Tags/Badges */}
          <div className="absolute bottom-3 left-3 flex gap-2">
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
              className="flex items-center gap-2 rounded-full bg-text-primary px-6 py-2.5 text-sm font-medium text-text-primary-foreground shadow-lg shadow-primary/25"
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
              {group.group_name}
            </h3>
            
            {/* Balance */}
            <p className="line-clamp-2 text-sm text-text-secondary">
              {group.net_balance > 0
                ? t("youGetBack", { amount: formatStoredAmount(group.net_balance, group.currency, locale) })
                : group.net_balance < 0
                ? t("youOwe", { amount: formatStoredAmount(Math.abs(group.net_balance), group.currency, locale) })
                : t("settledUp")}
            </p>
          </div>
          
          {/* Balance Badge */}
          <div className="mt-2">
            {group.net_balance > 0 ? (
              <div className={`inline-flex items-center gap-1.5 rounded-full ${statusStyle.bg} ${statusStyle.text} px-3 py-1.5 text-xs font-bold ${statusStyle.border} border`}>
                <TrendingUp className="h-3 w-3" />
                {t("getsBack", { amount: formatStoredAmount(group.net_balance, group.currency, locale) })}
              </div>
            ) : group.net_balance < 0 ? (
              <div className={`inline-flex items-center gap-1.5 rounded-full ${statusStyle.bg} ${statusStyle.text} px-3 py-1.5 text-xs font-bold ${statusStyle.border} border`}>
                <TrendingDown className="h-3 w-3" />
                {t("owes", { amount: formatStoredAmount(Math.abs(group.net_balance), group.currency, locale) })}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-xs font-bold text-text-secondary border border-border">
                <Wallet className="h-3 w-3" />
                {t("settledUp")}
              </div>
            )}
          </div>
          
          {/* Footer */}
          <div className="flex items-center justify-between border-t border-border/50 pt-4">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-primary/80 to-primary flex items-center justify-center text-text-primary-foreground font-bold text-sm border border-border/50">
                {group.group_name.charAt(0).toUpperCase()}
              </div>
              <div className="flex flex-col text-xs">
                <span className="font-medium text-text-primary">
                  {t("group")}
                </span>
                <span className="text-text-secondary">
                  {new Date(group.created_at).toLocaleDateString(locale === "ar" ? "ar-SA" : "en-US", {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1 text-xs text-text-secondary">
              <Clock className="h-3 w-3" />
              <span>{group.currency}</span>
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
        className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-primary/20 to-primary/10 flex items-center justify-center"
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
        className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-foreground text-background px-6 py-3 text-sm font-semibold shadow-lg transition-all hover:scale-105"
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
      {groups.slice(0, 6).map((group, index) => {
        const status = group.net_balance > 0
          ? "positive"
          : group.net_balance < 0
          ? "negative"
          : "neutral";
        const isFeatured = index === 0;
        const isOwner = group.owner_id === userId;

        return (
          <GlassGroupCard
            key={group.group_id}
            group={group}
            status={status}
            isFeatured={isFeatured}
            isOwner={isOwner}
          />
        );
      })}
    </div>
  );
}
