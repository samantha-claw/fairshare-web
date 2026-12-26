"use client";

import { Link } from "@/i18n/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Avatar } from "@/components/ui/avatar";
import { QrCode, UserPlus, Crown, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { Member, Group } from "@/types/group";

interface MembersTabProps {
  members: Member[];
  group: Group;
  isOwner: boolean;
  onOpenAddModal: () => void;
  onRemoveMember: (memberId: string, memberName: string, memberUsername: string) => void;
  onOpenQRModal: () => void;
  /** #477: an archived group's membership is history, so nothing may be added or removed. */
  readOnly?: boolean;
}

export function MembersTab({
  members,
  group,
  isOwner,
  onOpenAddModal,
  onRemoveMember,
  onOpenQRModal,
  readOnly = false,
}: MembersTabProps) {
  const t = useTranslations("membersTab");

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const removeActionButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (menuOpenId) {
      removeActionButtonRef.current?.focus();
    }
  }, [menuOpenId]);

  useEffect(() => {
    if (!menuOpenId) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const clickedMenu = menuRef.current?.contains(target);
      const clickedTrigger = triggerRefs.current[menuOpenId]?.contains(target);
      if (!clickedMenu && !clickedTrigger) {
        setMenuOpenId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpenId(null);
        triggerRefs.current[menuOpenId]?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpenId]);

  return (
    <div className="space-y-4">
      {/* Action Buttons */}
      <div className="flex gap-3">
        {isOwner && (
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={onOpenAddModal}
            disabled={readOnly}
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl border border-border bg-surface px-4 py-4 text-sm font-medium text-text-primary transition-all hover:bg-surface-2"
          >
            <UserPlus className="h-5 w-5" />
            {t("addMember")}
          </motion.button>
        )}
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={onOpenQRModal}
          disabled={readOnly}
          className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-text-primary px-4 py-4 text-sm font-medium text-surface transition-all hover:opacity-90"
        >
          <QrCode className="h-5 w-5" />
          {t("shareGroup")}
        </motion.button>
      </div>

      {/* Members Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {members.map((member, index) => {
          const isGroupOwner = member.id === group.owner_id;
          const isHovered = hoveredId === member.id;
          return (
            <motion.div
              key={member.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
              onMouseEnter={() => setHoveredId(member.id)}
              onMouseLeave={() => setHoveredId(null)}
              className="relative group"
            >
              <Link
                href={`/dashboard/profile/${member.id}`}
                className="block rounded-2xl border border-border bg-surface overflow-hidden transition-all hover:border-border-2 hover:shadow-lg"
              >
                {/* Avatar Section */}
                <div className="relative aspect-square bg-surface-2 overflow-hidden">
                  {member.avatar_url ? (
                    <motion.img
                      src={member.avatar_url}
                      alt={
                        member.display_name ||
                        member.full_name ||
                        member.username
                      }
                      className="h-full w-full object-cover"
                      animate={{
                        scale: isHovered ? 1.05 : 1,
                      }}
                      transition={{ duration: 0.3 }}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Avatar
                        src={member.avatar_url}
                        name={
                          member.display_name ||
                          member.full_name ||
                          member.username
                        }
                        size="lg"
                        className="h-20 w-20"
                      />
                    </div>
                  )}
                  {/* Overlay */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: isHovered ? 1 : 0 }}
                    className="absolute inset-0 bg-gradient-to-t from-text-primary/60 to-transparent"
                  />
                </div>

                {/* Info Section */}
                <div className="p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <h3 className="font-semibold text-text-primary truncate">
                      {member.display_name ||
                        member.full_name ||
                        member.username ||
                        t("unknownUser")}
                    </h3>
                    {isGroupOwner && (
                      <Crown className="h-4 w-4 text-text-secondary shrink-0" />
                    )}
                  </div>
                  <p className="text-sm text-text-secondary truncate">
                    <bdi dir="ltr">@{member.username}</bdi>
                  </p>
                </div>
              </Link>

              {/* Remove Button (Owner only) */}
              {/* #567: the wrapper and the menu below it both name the inline end. The menu is
                  positioned against this wrapper, not the card, so fixing only one of the two moves
                  the bug: the wrapper alone leaves the menu hanging off the card's outer edge, and
                  the menu alone pins it to a wrapper that is still on the physical right. */}
              {isOwner && !isGroupOwner && (
                <div className="absolute top-2 end-2 z-10">
                  <button
                    ref={(el) => {
                      triggerRefs.current[member.id] = el;
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      setMenuOpenId(
                        menuOpenId === member.id ? null : member.id
                      );
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-surface/80 backdrop-blur-sm text-text-secondary opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 transition-opacity hover:text-negative hover:bg-surface"
                    aria-label={t("openMemberActions")}
                    aria-haspopup="menu"
                    aria-expanded={menuOpenId === member.id}
                    aria-controls={
                      menuOpenId === member.id
                        ? `member-menu-${member.id}`
                        : undefined
                    }
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <AnimatePresence>
                    {menuOpenId === member.id && (
                      <motion.div
                        ref={menuRef}
                        id={`member-menu-${member.id}`}
                        role="menu"
                        initial={{ opacity: 0, scale: 0.95, y: -4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: -4 }}
                        onBlur={(e) => {
                          const nextFocus = e.relatedTarget as Node | null;
                          if (
                            !nextFocus ||
                            !menuRef.current?.contains(nextFocus)
                          ) {
                            setMenuOpenId(null);
                          }
                        }}
                        className="absolute end-0 top-full mt-1 z-50 min-w-[120px] rounded-xl border border-border bg-surface p-1 shadow-lg"
                      >
                        <button
                          ref={
                            menuOpenId === member.id
                              ? removeActionButtonRef
                              : null
                          }
                          autoFocus
                          role="menuitem"
                          disabled={readOnly}
                          onClick={(e) => {
                            e.preventDefault();
                            if (readOnly) return;
                            onRemoveMember(
                              member.id,
                              member.display_name || "",
                              member.username
                            );
                            setMenuOpenId(null);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-negative hover:bg-negative/10 transition-colors"
                        >
                          {t("remove")}
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </motion.div>
          );
        })}
      </div>

      {/* Member Count */}
      <div className="text-center text-sm text-text-tertiary pt-4">
        {t("memberCount", { count: members.length })}
      </div>
    </div>
  );
}
