"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { forwardRef, useImperativeHandle, useRef } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { Search, X, UserPlus, Clock, AtSign } from "lucide-react";
import type { SearchResultUser } from "@/types/friend";

// ==========================================
// 🧩 TYPES
// ==========================================
interface AddFriendSearchProps {
  searchTerm: string;
  onSearchTermChange: (term: string) => void;
  searchResults: SearchResultUser[];
  searching: boolean;
  sendingToId: string | null;
  cancellingId: string | null;
  onSendRequest: (username: string, userId: string) => void;
  onCancelRequest: (requestId: string) => void;
  isOutgoingPending: (userId: string) => boolean;
  getOutgoingRequestId: (userId: string) => string | null;
  onClearSearch: () => void;
}

export interface AddFriendSearchHandle {
  focusSearch: () => void;
}

// ==========================================
// ⚙️ LOGIC
// ==========================================
function resolveDisplayName(user: SearchResultUser, t?: ReturnType<typeof useTranslations>): string {
  if (user.display_name && user.display_name.trim().length > 0) {
    return user.display_name.trim();
  }
  if (user.username && user.username.trim().length > 0) {
    return user.username.trim();
  }
  return t ? t("unknownUser") : "Unknown User";
}

function resolveUsername(user: SearchResultUser): string {
  if (user.username && user.username.trim().length > 0) {
    return user.username.trim();
  }
  return "unknown";
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export const AddFriendSearch = forwardRef<AddFriendSearchHandle, AddFriendSearchProps>(
  function AddFriendSearch(
    {
      searchTerm,
      onSearchTermChange,
      searchResults,
      searching,
      sendingToId,
      cancellingId,
      onSendRequest,
      onCancelRequest,
      isOutgoingPending,
      getOutgoingRequestId,
      onClearSearch,
    },
    ref
  ) {
    const inputRef = useRef<HTMLInputElement>(null);
    const t = useTranslations("addFriendSearch");

    useImperativeHandle(ref, () => ({
      focusSearch: () => {
        inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        inputRef.current?.focus();
      },
    }));

    const hasQuery = searchTerm.trim().length > 0;

    return (
      <section className="relative overflow-hidden rounded-2xl border border-border/50 bg-surface/30 backdrop-blur-md">
        {/* Header */}
        <div className="relative border-b border-border/50 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-text-primary/10">
              <UserPlus className="h-4 w-4 text-text-primary" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-text-primary">{t("title")}</h2>
              <p className="text-xs text-text-secondary">{t("subtitle")}</p>
            </div>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative px-5 py-4">
          <div className="relative">
            <Search className="absolute start-4 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
            <input
              ref={inputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => onSearchTermChange(e.target.value)}
              placeholder={t("placeholder")}
              className="block w-full rounded-xl border border-border bg-surface py-3 ps-11 pe-11 text-sm text-text-primary placeholder-muted-foreground transition-all duration-200 focus:border-text-secondary focus:outline-none focus:ring-2 focus:ring-text-secondary"
            />
            {hasQuery && (
              <button
                type="button"
                onClick={() => {
                  onClearSearch();
                  inputRef.current?.focus({ preventScroll: true });
                }}
                className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Searching Indicator */}
          {searching && (
            <div className="mt-3 flex items-center justify-center gap-2 py-2 text-xs text-text-secondary">
              <Spinner className="h-3.5 w-3.5" />
              {t("searching")}
            </div>
          )}
        </div>

        {/* Results */}
        {hasQuery && !searching && (
          <div className="border-t border-border/50 px-5 pb-5">
            {searchResults.length === 0 ? (
              <div className="flex flex-col items-center py-8 text-center">
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-surface-2">
                  <Search className="h-5 w-5 text-text-secondary" />
                </div>
                <p className="text-sm font-medium text-text-primary">{t("noUsersFound")}</p>
                <p className="mt-0.5 text-xs text-text-secondary">{t("tryDifferent")}</p>
              </div>
            ) : (
              <div className="space-y-2 pt-3">
                {/* Results Count */}
                <p className="mb-3 text-xs font-bold uppercase tracking-widest text-text-secondary">
                  {t("resultLabel", { count: searchResults.length })}
                </p>

                {searchResults.map((user) => {
                  const isPending = isOutgoingPending(user.id);
                  const outgoingId = getOutgoingRequestId(user.id);
                  const isSending = sendingToId === user.id;
                  const isCancelling = outgoingId ? cancellingId === outgoingId : false;
                  const displayName = resolveDisplayName(user, t);
                  const username = resolveUsername(user);

                  return (
                    <div
                      key={user.id}
                      className="group relative flex items-center gap-3.5 rounded-xl border border-border/50 bg-surface p-4 transition-all duration-300 hover:border-border-2 hover:shadow-lg hover:shadow-sm"
                    >
                      {/* Avatar */}
                      <Link
                        href={username && username !== "unknown" ? `/dashboard/u/${username}` : `/dashboard/profile/${user.id}`}
                        className="relative flex-shrink-0 transition-transform duration-200 group-hover:scale-105"
                      >
                        <Avatar src={user.avatar_url} name={displayName} size="md" />
                      </Link>

                      {/* User Info */}
                      <div className="min-w-0 flex-1">
                        <Link
                          href={username && username !== "unknown" ? `/dashboard/u/${username}` : `/dashboard/profile/${user.id}`}
                          className="block truncate text-sm font-bold text-text-primary transition-colors group-hover:text-text-primary"
                        >
                          {displayName}
                        </Link>
                        {/* #401: same icon-based @ as the profile header, so the row is ltr for
                            the same reason. `inline-flex` is load-bearing here and not in the
                            header: this row is a full-width block inside a `flex-1` cell, and a
                            block with dir="ltr" put the handle at the far left of the card,
                            misaligned with the name above it. Shrink-wrapped, it keeps the card's
                            start edge and reads `@ name`. Measured at 1280: block 58, inline 1144.
                            `max-w-full` is the other half: a shrink-wrapped row sizes to its
                            longest line, so at 320px a handle near the 30-character limit ran 23px
                            past the card's start edge and stopped truncating. Capped at 100% it
                            ellipsizes inside the card instead. Measured at 320: row 23 -> 50. */}
                        <div className="mt-0.5 inline-flex max-w-full items-center gap-1" dir="ltr">
                          <AtSign className="h-3 w-3 flex-shrink-0 text-text-secondary" />
                          <p className="truncate text-xs font-medium text-text-secondary">{username}</p>
                        </div>
                      </div>

                      {/* Action Button */}
                      <div className="flex-shrink-0">
                        {isPending ? (
                          <button
                            onClick={() => outgoingId && onCancelRequest(outgoingId)}
                            disabled={isCancelling}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-all duration-200 hover:border-negative hover:bg-negative-bg hover:text-negative disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isCancelling ? (
                              <>
                                <Spinner className="h-3 w-3" />
                                <span>{t("cancelling")}</span>
                              </>
                            ) : (
                              <>
                                <Clock className="h-3 w-3" />
                                <span className="group-hover:hidden">{t("pending")}</span>
                                <span className="hidden group-hover:inline">{t("cancel")}</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <button
                            onClick={() => onSendRequest(username, user.id)}
                            disabled={isSending}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-text-primary px-3.5 py-2 text-xs font-semibold text-background shadow-sm transition-all duration-200 hover:bg-text-primary/90 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isSending ? (
                              <>
                                <Spinner className="h-3 w-3" />
                                <span>{t("sending")}</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="h-3 w-3" />
                                <span>{t("addFriend")}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    );
  }
);
