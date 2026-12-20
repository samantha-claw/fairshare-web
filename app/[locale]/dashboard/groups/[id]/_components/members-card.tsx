"use client";

import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { Avatar } from "@/components/ui/avatar";
import { useTranslations } from "next-intl";
import type { Member, Group } from "@/types/group";

interface MembersCardProps {
  members: Member[];
  group: Group;
  isOwner: boolean;
  onOpenAddModal: () => void;
  onRemoveMember: (memberId: string, memberName: string) => void;
}

export function MembersCard({
  members,
  group,
  isOwner,
  onOpenAddModal,
  onRemoveMember,
}: MembersCardProps) {
  const t = useTranslations("membersCard");
  const tCommon = useTranslations("common");

  return (
    <section className="rounded-xl border border-border bg-surface p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-text-primary">{t("title")}</h2>
        {isOwner && (
          <Button variant="primary" size="sm" onClick={onOpenAddModal}>
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            {tCommon("add")}
          </Button>
        )}
      </div>

      <div className="space-y-2">
        {members.map((m) => (
          <div
            key={m.id}
            className="group flex items-center gap-3 rounded-lg border border-border bg-surface-2/50 p-3 transition-all hover:border-border-2 hover:shadow-sm"
          >
            <Link href={`/dashboard/profile/${m.id}`}>
              <Avatar src={m.avatar_url} name={m.display_name || m.full_name || m.username} size="md" />
            </Link>
            <div className="min-w-0 flex-1">
              <Link
                href={`/dashboard/profile/${m.id}`}
                className="block truncate text-sm font-medium text-text-primary hover:text-text-primary hover:underline"
              >
                {m.display_name || m.full_name}
              </Link>
              <p className="truncate text-xs text-text-secondary">@{m.username}</p>
            </div>
            {m.id === group.owner_id && (
              <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-text-secondary ring-1 ring-inset ring-border-2">
                {t("owner")}
              </span>
            )}
            {isOwner && m.id !== group.owner_id && (
              <button
                onClick={() => onRemoveMember(m.id, m.display_name || m.username)}
                className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-negative opacity-100 transition-all hover:bg-negative-bg sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
              >
                {t("remove")}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
