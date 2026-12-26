"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import {
  User,
  CalendarDays,
  AtSign,
  FileText,
} from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import type { UserProfile } from "@/types/profile";

// ==========================================
// 🧩 TYPES
// ==========================================
interface ProfileInfoCardProps {
  profile: UserProfile;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function ProfileInfoCard({ profile }: ProfileInfoCardProps) {
  const t = useTranslations("profile");
  const locale = useLocale();

  return (
    <div className="rounded-3xl border border-border bg-surface p-6 shadow-sm">
      <div className="mb-5 flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50">
          <FileText className="h-3.5 w-3.5 text-text-primary" />
        </div>
        <h3 className="text-sm font-bold text-text-primary">
          {t("title")}
        </h3>
      </div>

      <div className="space-y-4">
        {/* Full Name */}
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2/50 p-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-text-primary">
            <User className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">
              {t("fullName")}
            </p>
            <p className="text-sm font-medium text-text-primary">
              {/* #660: user-entered, and a fallback expression - see the re-sweep note in the PR. */}
              <bdi>{profile.full_name || t("notProvided")}</bdi>
            </p>
          </div>
        </div>

        {/* Username */}
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2/50 p-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
            <AtSign className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">
              {t("usernameLabel")}
            </p>
            <p className="text-sm font-medium text-text-primary">
              <bdi dir="ltr">@{profile.username}</bdi>
            </p>
          </div>
        </div>

        {/* Joined Date */}
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2/50 p-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">
              {t("joinedFairShare")}
            </p>
            <p className="text-sm font-medium text-text-primary">
              {new Date(profile.created_at).toLocaleDateString(locale, {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          </div>
        </div>

        {/* Bio */}
        {profile.bio && profile.bio.trim().length > 0 && (
          <div className="flex items-start gap-3 rounded-2xl bg-surface-2/50 p-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">
                {t("bioLabel")}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-text-primary">
                {profile.bio}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
