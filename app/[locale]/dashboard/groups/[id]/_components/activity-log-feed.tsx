"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock, Zap } from "lucide-react";
import { formatStoredAmount } from "@/lib/money";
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

/**
 * The amount a row stored, formatted in the row's own currency, or null when either part is missing.
 *
 * #450: the insert already writes `amount` and `currency` into `metadata`, so this reads what the row
 * carries rather than joining anything. A row whose amount cannot be read exactly formats as a dash,
 * and a dash is not worth a sentence - the caller falls back to the plain label instead.
 */
function rowAmount(metadata: Record<string, unknown> | null, locale: string): string | null {
  const currency = field(metadata, "currency");
  const amount = metadata?.amount;
  if (!currency) return null;
  if (typeof amount !== "number" && typeof amount !== "string") return null;
  const formatted = formatStoredAmount(amount, currency, locale);
  return formatted === "\u2014" ? null : formatted;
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

/**
 * #660: a user-entered run is isolated, or the sentence's own direction decides where its neutral
 * characters land - on an Arabic line `[AUDIT] Dinner` reads `Dinner [AUDIT]`, because `[` is neutral
 * and takes the paragraph's direction.
 *
 * Measured in Chromium at this list's own width (196px, 12px, `break-words`), against the sentences in
 * the catalogue rather than a hand-written string: without isolation the `[` sits 37px to the right of
 * the `A` it belongs to, in the added row and in both ownership names; with it, 4.6px to the left, which
 * is where it belongs. The amount is deliberately not wrapped: `formatStoredAmount` formats through
 * `Intl.NumberFormat`, whose output already carries its own RLM marks, and the same measurement put the
 * digits and the currency symbol in identical positions with and without a `<bdi>` around them.
 */
function isolate(chunks: ReactNode): ReactNode {
  return <bdi>{chunks}</bdi>;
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

  function rowText(row: ActivityLogRow): ReactNode {
    if (!isKnownAction(row.action)) return t("fallback");

    // #450: the row already stores which expense and how much, and the generic label threw it away.
    // Two expenses on the same day rendered as two identical lines, which is the one thing an
    // activity log exists to prevent. A row missing either part falls through to the plain label
    // rather than saying `Added "" for -`.
    if (row.action === "expense_added" || row.action === "expense_deleted") {
      const name = field(row.metadata, "expense_name");
      const amount = rowAmount(row.metadata, locale);
      if (name && amount) {
        // Two literal calls rather than a key chosen at runtime: the catalogue guard (#494) can only
        // check a key it can read in the source.
        return row.action === "expense_added"
          ? t.rich("expenseAddedNamed", { expense: isolate, name, amount })
          : t.rich("expenseDeletedNamed", { expense: isolate, name, amount });
      }
    }

    // A currency change carries its own from/to (#435/#446). Without this it reads as "The group was
    // updated", which is indistinguishable from any other group edit.
    if (row.action === "group_updated") {
      const from = field(row.metadata, "from");
      const to = field(row.metadata, "to");
      if (field(row.metadata, "field") === "currency" && from && to) {
        return t("currencyChanged", { from, to });
      }

      // #576: the description edit writes the same action with `field: 'description'`, and without
      // this branch the row falls through to "The group was updated" - true, and indistinguishable
      // from any other group edit, which is the one thing an activity log exists to prevent.
      if (field(row.metadata, "field") === "description") {
        // `to` is NULL when the description was cleared: the function stores
        // `nullif(btrim(coalesce(_description, '')), '')`, so a removal is a real update and reads as
        // one. A row that said "updated" would leave the group looking like it still had a
        // description.
        return field(row.metadata, "to") ? t("descriptionChanged") : t("descriptionCleared");
      }
    }

    if (row.action === "ownership_transferred") {
      // #252 writes both owners into the row, so it names them on its own. The member lists are only
      // a fallback for a row written before `old_owner_display_name` existed, never the primary path.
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

      return t.rich("ownershipTransferred", { from: isolate, to: isolate, fromName: from, toName: to });
    }

    // One label path for every action that has nothing more to say, so the catalogue guard sees a
    // single unresolvable key rather than one per branch.
    return t(ACTION_LABELS[row.action]);
  }

  function rowDate(createdAt: string): string {
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US", {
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
