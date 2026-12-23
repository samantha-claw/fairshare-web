"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useLocale, useTranslations } from "next-intl";
import { Clock, Zap } from "lucide-react";
import type { ActivityLogRow, Member } from "@/types/group";

// ==========================================
// ⚙️ LOGIC
// ==========================================

/**
 * Every value `activity_action` carries today, plus the transfer #252 added. A value that is not in
 * this map renders as the generic line below rather than as raw enum text: the enum can grow in a
 * migration, and the app must not put `some_new_action` on someone's screen when it does (#265).
 */
const ACTION_LABELS = {
  expense_added: "expenseAdded",
  expense_deleted: "expenseDeleted",
  settlement_recorded: "settlementRecorded",
  member_added: "memberAdded",
  member_removed: "memberRemoved",
  group_created: "groupCreated",
  group_updated: "groupUpdated",
  settlement_initiated: "settlementInitiated",
  settlement_approved: "settlementApproved",
  settlement_rejected: "settlementRejected",
  settlement_deleted: "settlementDeleted",
  ownership_transferred: "ownershipTransferred",
} as const;

type KnownAction = keyof typeof ACTION_LABELS;

function isKnownAction(action: string): action is KnownAction {
  return Object.prototype.hasOwnProperty.call(ACTION_LABELS, action);
}

/** A metadata field, or null when it is missing, empty or not a string. */
function field(metadata: Record<string, unknown> | null, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The name a member is shown under, in the order the rest of the app prefers. */
function memberName(
  id: string | null,
  members: Member[],
  formerMembers: Member[]
): string | null {
  if (!id) return null;
  const match = [...members, ...formerMembers].find((m) => m.id === id);
  if (!match) return null;
  return match.display_name || match.full_name || match.username || null;
}

interface GroupActivityFeedProps {
  rows: ActivityLogRow[];
  members: Member[];
  formerMembers: Member[];
  loading: boolean;
  failed: boolean;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function GroupActivityFeed({
  rows,
  members,
  formerMembers,
  loading,
  failed,
}: GroupActivityFeedProps) {
  const t = useTranslations("groupActivity");
  const locale = useLocale();

  function rowText(row: ActivityLogRow): string {
    if (!isKnownAction(row.action)) return t("fallback");

    if (row.action !== "ownership_transferred") {
      return t(ACTION_LABELS[row.action]);
    }

    // #252 writes both owners into the row, so it names them on its own. The member lists are only a
    // fallback for a row written before `old_owner_display_name` existed, never the primary path.
    const from =
      field(row.metadata, "old_owner_display_name") ??
      field(row.metadata, "old_owner_username") ??
      memberName(field(row.metadata, "old_owner_id"), members, formerMembers) ??
      t("someone");
    const to =
      field(row.metadata, "new_owner_display_name") ??
      field(row.metadata, "new_owner_username") ??
      memberName(field(row.metadata, "new_owner_id"), members, formerMembers) ??
      t("someone");

    return t("ownershipTransferred", { from, to });
  }

  function rowDate(createdAt: string): string {
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(locale === "ar" ? "ar-SA" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 dark:bg-indigo-500/15">
          <Zap className="h-3.5 w-3.5 text-text-primary" />
        </div>
        <h3 className="text-sm font-bold text-text-primary">{t("title")}</h3>
      </div>

      {loading ? (
        <p className="text-xs text-text-tertiary">{t("loading")}</p>
      ) : failed ? (
        <p className="text-xs text-text-tertiary">{t("unavailable")}</p>
      ) : rows.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-4 text-xs text-text-tertiary">
          <Clock className="h-3.5 w-3.5" />
          {t("empty")}
        </div>
      ) : (
        <ul className="space-y-1">
          {/* The sentence wraps and the date sits under it. Side by side, a 12px sentence in a ~196px
              column clipped before the new owner's name at phone width, which is the one thing this
              list exists to show (#265 review). */}
          {rows.map((row) => (
            <li key={row.id} className="rounded-xl px-3 py-2 hover:bg-surface-2/80">
              <p className="break-words text-xs font-medium leading-snug text-text-primary">
                {rowText(row)}
              </p>
              <p className="mt-0.5 text-[10px] text-text-tertiary">
                {rowDate(row.created_at)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
