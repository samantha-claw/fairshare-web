"use client";

import { useTranslations } from "next-intl";
import { useProfile } from "@/hooks/use-profile";
import { Spinner } from "@/components/ui/spinner";
import { ProfileHeader } from "./_components/profile-header";
import { ShareProfileModal } from "./_components/share-profile-modal";
import { StatsWidgets } from "./_components/stats-widgets";
import { ActivityLog } from "./_components/activity-log";
import { ProfileInfoCard } from "./_components/profile-info-card";

export default function MyProfilePage() {
  const p = useProfile();
  const t = useTranslations("profile");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");

  if (p.loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-2 text-text-secondary">
          <Spinner className="h-5 w-5" />
          {t("loading")}
        </div>
      </div>
    );
  }

  if (p.error || !p.profile) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center p-4 text-center">
        <div className="rounded-3xl border border-border bg-surface p-8 shadow-sm">
          <h2 className="text-xl font-bold text-text-primary">
            {tErrors("somethingWentWrong")}
          </h2>
          <p className="mt-2 text-sm text-text-secondary">
            {tErrors("errorLoading", { context: t("title") })}
          </p>
          <button
            onClick={p.handleBack}
            className="mt-6 rounded-2xl bg-surface-2 px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:bg-gray-200"
          >
            {tCommon("goBack")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <div className="space-y-6">
        <ProfileHeader
          profile={p.profile}
          isOwnProfile={p.isOwnProfile}
          friendStatus={p.friendStatus}
          isProcessing={p.isProcessing}
          onAddFriend={p.handleAddFriend}
          onCancelRequest={p.handleCancelRequest}
          onShareProfile={p.openShareModal}
          onEditProfile={p.navigateToEdit}
        />

        <StatsWidgets
          stats={p.stats}
          groups={p.groups}
          isOwnProfile={p.isOwnProfile}
        />

        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <ProfileInfoCard profile={p.profile} />
          </div>
          <div className="lg:col-span-3">
            <ActivityLog
              activities={p.activities}
              isOwnProfile={p.isOwnProfile}
            />
          </div>
        </div>
      </div>

      <ShareProfileModal
        isOpen={p.isShareModalOpen}
        onClose={p.closeShareModal}
        profileUrl={p.profileUrl}
        displayName={
          p.profile.display_name ||
          p.profile.full_name ||
          p.profile.username
        }
        username={p.profile.username}
      />
    </div>
  );
}
