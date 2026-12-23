"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import { motion } from "framer-motion";
import { Check, Users, UserCheck, ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Friend } from "@/types/friend";

// ==========================================
// 🧩 TYPES
// ==========================================
interface FriendCardProps {
  friend: Friend;
  onRemove: (friendId: string) => void;
}

// ==========================================
// 🎨 PROFILE HOVER CARD (Premium Design)
// ==========================================
export function FriendCard({ friend, onRemove }: FriendCardProps) {
  const t = useTranslations("friendCard");
  const displayName = friend.friend_display_name || friend.friend_username;
  const avatarUrl = friend.friend_avatar_url;
  const description = t("userTagline");

  return (
    <motion.div
      data-slot="friend-card"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ scale: 1.02, y: -4 }}
      transition={{ type: "spring", stiffness: 400, damping: 28, mass: 0.6 }}
      className="relative w-full aspect-[4/5] rounded-2xl border border-border/20 text-text-primary overflow-hidden shadow-lg cursor-pointer group backdrop-blur-sm"
    >
      {/* Full Cover Image (Avatar) */}
      <motion.img
        src={avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${friend.friend_id}`}
        alt={displayName}
        className="absolute inset-0 w-full h-full object-cover"
        whileHover={{ scale: 1.05 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
      />

      {/* Smooth Blur Overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-background/95 via-background/50 via-background/20 to-transparent" />
      <div className="absolute bottom-0 left-0 right-0 h-2/3 bg-gradient-to-t from-background/90 via-background/40 to-transparent backdrop-blur-[1px]" />

      {/* Content */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1, type: "spring", stiffness: 400, damping: 28 }}
        className="absolute bottom-0 left-0 right-0 p-5 space-y-3"
      >
        {/* Name and Verification */}
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold text-text-primary truncate">
            {displayName}
          </h2>
          <motion.div
            className="flex items-center justify-center w-5 h-5 rounded-full bg-text-primary text-background flex-shrink-0"
            whileHover={{ scale: 1.1, rotate: 5 }}
          >
            <Check className="w-3 h-3" />
          </motion.div>
        </div>

        {/* Description */}
        <p className="text-text-secondary text-sm leading-relaxed line-clamp-1">
          {description}
        </p>

        {/* Stats */}
        <div className="flex items-center gap-4 pt-1">
          <div className="flex items-center gap-1.5 text-text-secondary">
            <Users className="w-3.5 h-3.5" />
            <span className="font-semibold text-text-primary text-sm">0</span>
            <span className="text-xs">{t("followers")}</span>
          </div>
          <div className="flex items-center gap-1.5 text-text-secondary">
            <UserCheck className="w-3.5 h-3.5" />
            <span className="font-semibold text-text-primary text-sm">0</span>
            <span className="text-xs">{t("following")}</span>
          </div>
        </div>

        {/* Action Buttons. Stacked rather than side by side: at the card's narrowest width the row gave
            each button 129px, and the label needs 127px for "View Profile" and 207px for the Arabic
            "عرض الملف الشخصي" - measured in a browser at 276px and 352px cards, the Arabic label wrapped
            to three lines at the narrow width and two at the wide one. Full width fits both, so the
            copy stays as it is and the type is not shrunk to make it fit (#437). */}
        <div className="flex flex-col gap-2 pt-2">
          <Link
            href={`/dashboard/profile/${friend.friend_id}`}
            className="flex-1"
          >
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              className="w-full cursor-pointer py-2.5 px-4 rounded-xl font-semibold text-sm transition-all duration-200 border border-border/20 shadow-sm bg-text-primary text-background hover:bg-text-primary/90 flex items-center justify-center gap-2"
            >
              <ArrowUpRight className="h-4 w-4" />
              {t("viewProfile")}
            </motion.button>
          </Link>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={(e) => {
              e.preventDefault();
              onRemove(friend.friend_id);
            }}
            className="w-full cursor-pointer py-2.5 px-4 rounded-xl font-semibold text-sm transition-all duration-200 border border-border/20 shadow-sm bg-surface-2 text-text-secondary hover:bg-negative-bg hover:text-negative hover:border-negative/30"
          >
            {t("remove")}
          </motion.button>
        </div>
      </motion.div>
    </motion.div>
  );
}
