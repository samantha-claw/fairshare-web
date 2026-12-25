"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Spinner } from "@/components/ui/spinner";
import {
  Share2,
  Pencil,
  UserPlus,
  UserCheck,
  X,
  Check,
  CalendarDays,
  AtSign,
  Shield,
  Sparkles,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { UserProfile, FriendStatus } from "@/types/profile";

// ==========================================
// 🧩 TYPES
// ==========================================
type FriendshipDirection = "incoming" | "outgoing" | null;

interface ProfileHeaderProps {
  profile: UserProfile;
  isOwnProfile: boolean;
  friendStatus: FriendStatus;
  friendshipDirection?: FriendshipDirection;
  isProcessing: boolean;
  onAddFriend: () => void;
  onCancelRequest: () => void;
  onAcceptRequest?: () => void;
  onShareProfile: () => void;
  onEditProfile?: () => void;
}

// ==========================================
// 🎨 AVATAR FALLBACK HELPER
// ==========================================
function getInitials(name: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function ProfileHeader({
  profile,
  isOwnProfile,
  friendStatus,
  friendshipDirection = null,
  isProcessing,
  onAddFriend,
  onCancelRequest,
  onAcceptRequest,
  onShareProfile,
  onEditProfile,
}: ProfileHeaderProps) {
  const locale = useLocale();
  const t = useTranslations("profileHeader");
  const t2 = useTranslations("common");
  const displayName =
    profile.display_name || profile.full_name || profile.username || t2("someone");
  // #181, narrow form: this screen printed two different digit conventions side by side. The info
  // card below formats with the bare locale (Latin digits for "ar"), so the header does the same and
  // the two dates agree. The app-wide convention is still open and is not decided here.
  const joinDate = new Date(profile.created_at).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="relative overflow-hidden rounded-[2rem] border border-border bg-surface shadow-sm">
      {/* ── Banner Gradient ───────────────────────── */}
      <div className="relative h-48 overflow-hidden bg-gradient-to-br from-text-primary via-text-secondary to-border sm:h-56">
        {/* Decorative Elements */}
        <div className="absolute -end-12 -top-12 h-48 w-48 rounded-full bg-surface/20 blur-3xl" />
        <div className="absolute bottom-0 start-1/4 h-32 w-32 rounded-full bg-purple-400/20 blur-2xl" />
        <div className="absolute start-1/2 top-1/3 h-24 w-24 -translate-x-1/2 rtl:translate-x-1/2 rounded-full bg-surface/10 blur-2xl" />

        {/* Top Actions — Glassmorphism */}
        {/* #564: the inline end, so the cluster mirrors to the left in Arabic instead of sitting where
            the banner's own content ends up. */}
        <div className="absolute end-4 top-4 z-10 flex items-center gap-2">
          <button
            onClick={onShareProfile}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-surface/10 px-4 py-2 text-sm font-medium text-white backdrop-blur-md transition-all duration-200 hover:bg-surface/20 active:scale-95"
          >
            <Share2 className="h-4 w-4" />
            {t("share")}
          </button>

          {isOwnProfile && onEditProfile && (
            <button
              onClick={onEditProfile}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-surface/10 px-4 py-2 text-sm font-medium text-white backdrop-blur-md transition-all duration-200 hover:bg-surface/20 active:scale-95"
            >
              <Pencil className="h-4 w-4" />
              {t("edit")}
            </button>
          )}
        </div>
      </div>

      {/* ── Centered Profile Content ─────────────── */}
      <div className="relative flex flex-col items-center px-6 pb-10">
        {/* Avatar — Large, centered, overlapping the banner */}
        <div className="relative -mt-20 z-10 sm:-mt-24">
          <div className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-full border-[6px] border-white bg-surface shadow-xl ring-1 ring-black/5 sm:h-36 sm:w-36">
            {/* #399: the disc keeps its pale gradient in both themes, so the initials cannot use a
                theme token - text-primary flips to #F0F0F0 in dark and measured 1.07:1 on this
                background. indigo-950 is a fixed ink from the disc's own family: 12.98:1 against
                both gradient stops, in either theme. */}
            {profile.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={displayName}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-blue-100 to-indigo-100 text-3xl font-bold text-indigo-950">
                {getInitials(displayName)}
              </div>
            )}
          </div>

          {/* Online Indicator */}
          {isOwnProfile && (
            <div className="absolute bottom-2 end-2 h-6 w-6 rounded-full border-4 border-white bg-emerald-500 shadow-sm" />
          )}
        </div>

        {/* Display Name */}
        <div className="mt-4 flex flex-col items-center justify-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary">
            {displayName}
          </h1>

          {/* Username */}
          {/* #401: the row is `dir="ltr"`, not just the string. The @ here is an icon, not a
              character, so the flex row is what decides the order: in an RTL page the first child
              is laid out at the right edge and the header read `7play_519 @`. With the row set to
              ltr the icon stays left of the name in both locales, and the handle is isolated from
              the page direction at the same time. Measured at 1280: icon 675 -> 589, name 589 -> 609. */}
          <div
            className="mt-1 flex items-center gap-1 text-base font-medium text-text-secondary"
            dir="ltr"
          >
            <AtSign className="h-4 w-4" />
            <span>{profile.username}</span>
          </div>
        </div>

        {/* Friend Badge (If Applicable) */}
        {friendStatus === "friends" && (
          <div className="mt-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">
              <UserCheck className="h-3 w-3" />
              {t("friend")}
            </span>
          </div>
        )}

        {/* Bio */}
        {profile.bio && profile.bio.trim().length > 0 && (
          <p className="mt-4 max-w-md text-center text-sm leading-relaxed text-text-secondary">
            {profile.bio}
          </p>
        )}

        {/* Meta — Joined & Public */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-text-tertiary">
            <CalendarDays className="h-3.5 w-3.5" />
            <span>{t("joined", { date: joinDate })}</span>
          </div>
          {profile.is_public && (
            <>
              <span className="h-1 w-1 rounded-full bg-gray-300"></span>
              <div className="flex items-center gap-1 text-xs font-medium text-text-tertiary">
                <Shield className="h-3.5 w-3.5" />
                <span>{t("publicProfile")}</span>
              </div>
            </>
          )}
        </div>

        {/* Friend Action Buttons */}
        {!isOwnProfile && (
          <div className="mt-6 w-full max-w-xs">
            {/* ── No friendship → "Add Friend" ── */}
            {friendStatus === "none" && (
              <button
                onClick={onAddFriend}
                disabled={isProcessing}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-text-primary to-text-secondary py-3.5 text-sm font-bold text-white shadow-lg shadow-indigo-500/20 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-indigo-500/30 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isProcessing ? (
                  <Spinner className="h-5 w-5" />
                ) : (
                  <UserPlus className="h-5 w-5" />
                )}
                {t("addFriend")}
              </button>
            )}

            {/* ── Pending: I sent it (outgoing) → "Cancel Request" ── */}
            {friendStatus === "pending" && friendshipDirection === "outgoing" && (
              <button
                onClick={onCancelRequest}
                disabled={isProcessing}
                className="group flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 py-3.5 text-sm font-bold text-amber-700 transition-all duration-300 hover:border-red-300 hover:bg-red-50 hover:text-red-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isProcessing ? (
                  <Spinner className="h-5 w-5" />
                ) : (
                  <>
                    <span className="flex items-center gap-1.5 group-hover:hidden">
                      <UserCheck className="h-5 w-5" />
                      {t("requestSent")}
                    </span>
                    <span className="hidden items-center gap-1.5 group-hover:flex">
                      <X className="h-5 w-5" />
                      {t("cancelRequest")}
                    </span>
                  </>
                )}
              </button>
            )}

            {/* ── Pending: They sent it (incoming) → "Accept" + "Decline" ── */}
            {friendStatus === "pending" && friendshipDirection === "incoming" && (
              <div className="space-y-2.5">
                {/* Info badge */}
                <div className="flex items-center justify-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-2">
                  <UserPlus className="h-3.5 w-3.5 text-positive" />
                  <span className="text-xs font-semibold text-text-primary">
                    {t("sentYouRequest")}
                  </span>
                </div>

                {/* Accept + Decline buttons */}
                <div className="flex gap-2.5">
                  <button
                    onClick={onCancelRequest}
                    disabled={isProcessing}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-border bg-surface py-3 text-sm font-bold text-text-secondary transition-all duration-200 hover:border-red-200 hover:bg-red-50 hover:text-red-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isProcessing ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <>
                        <X className="h-4 w-4" />
                        {t("decline")}
                      </>
                    )}
                  </button>
                  <button
                    onClick={onAcceptRequest}
                    disabled={isProcessing}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-500/20 transition-all duration-200 hover:shadow-xl active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isProcessing ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        {t("accept")}
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* ── Pending: direction unknown (fallback) → "Cancel" ── */}
            {friendStatus === "pending" && !friendshipDirection && (
              <button
                onClick={onCancelRequest}
                disabled={isProcessing}
                className="group flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 py-3.5 text-sm font-bold text-amber-700 transition-all duration-300 hover:border-red-300 hover:bg-red-50 hover:text-red-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isProcessing ? (
                  <Spinner className="h-5 w-5" />
                ) : (
                  <>
                    <span className="flex items-center gap-1.5 group-hover:hidden">
                      <UserCheck className="h-5 w-5" />
                      {t("requested")}
                    </span>
                    <span className="hidden items-center gap-1.5 group-hover:flex">
                      <X className="h-5 w-5" />
                      {t("cancel")}
                    </span>
                  </>
                )}
              </button>
            )}

            {/* ── Already friends ── */}
            {friendStatus === "friends" && (
              <div className="flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 py-3.5 text-sm font-bold text-emerald-700">
                <UserCheck className="h-5 w-5" />
                {t("friends")}
                <Sparkles className="h-4 w-4 text-emerald-700" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}