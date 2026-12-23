"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Friend } from "@/types/friend";

// ==========================================
// 🧩 TYPES
// ==========================================
interface FriendCardProps {
  friend: Friend;
  onRemove: (friend: Friend) => void;
}

// ==========================================
// 🎨 PROFILE HOVER CARD (Premium Design)
// ==========================================
export function FriendCard({ friend, onRemove }: FriendCardProps) {
  const t = useTranslations("friendCard");
  const displayName = friend.friend_display_name || friend.friend_username;
  const avatarUrl = friend.friend_avatar_url;
  // #438: the handle is the one field that identifies the account, and this card is where a user
  // picks which connection to remove. `profiles.username` is NOT NULL and unique (case-insensitively
  // too), so it is always there to show - including when the display name is missing, which is when
  // the card used to fall back to it and hide it among the rest of the name.
  const handle = friend.friend_username ? `@${friend.friend_username}` : null;

  return (
    <motion.div
      data-slot="friend-card"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ scale: 1.02, y: -4 }}
      transition={{ type: "spring", stiffness: 400, damping: 28, mass: 0.6 }}
      className="relative w-full aspect-[4/5] rounded-2xl border border-border/20 text-text-primary overflow-hidden shadow-lg cursor-pointer group backdrop-blur-sm"
    >
      {/* Full Cover Image (Avatar). With no stored avatar the card shows the initial rather than a
          generated face: a dicebear portrait is invented identity on the card that decides who gets
          removed (#438). */}
      {avatarUrl ? (
        <motion.img
          src={avatarUrl}
          alt={displayName}
          className="absolute inset-0 w-full h-full object-cover"
          whileHover={{ scale: 1.05 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
        />
      ) : (
        <div aria-hidden className="absolute inset-0 flex items-center justify-center bg-surface-2">
          <span className="text-6xl font-black text-text-tertiary">
            {displayName.charAt(0).toUpperCase()}
          </span>
        </div>
      )}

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
        {/* Name and the handle that identifies the account. The check badge and the follower counts
            are gone: `Friend` carries no verification field, and the schema has no follow system at
            all, so both were decoration standing in for identity data (#438). */}
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold text-text-primary truncate">
            {displayName}
          </h2>
        </div>

        {handle ? (
          // ltr, so an Arabic page does not move the @ and the latin handle around the line.
          // #499: shrink-wrapped, not a full-width block. A block with `dir="ltr"` puts its
          // `text-align: start` at the block's left edge, which on an Arabic page left the handle
          // 210px from the name above it (measured at 1280: name 547-571, handle starting at 337 in
          // a content box of 337-571). `inline-block` sizes to the text and keeps the card's start
          // edge; `max-w-full` is what still lets `truncate` ellipsize a long handle instead of
          // running past that edge (#401 did the same for the friends search list).
          <p dir="ltr" className="inline-block max-w-full truncate text-text-secondary text-sm leading-relaxed">
            {handle}
          </p>
        ) : null}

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
              onRemove(friend);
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
