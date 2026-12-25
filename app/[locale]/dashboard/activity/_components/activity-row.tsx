"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import {
  ArrowLeftRight,
  Receipt,
  Settings2,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { field, relativeTime, rowAmount, type ActivityFeedRow } from "@/lib/activity/feed";

// ==========================================
// 🧩 TYPES
// ==========================================
interface ActivityRowProps {
  row: ActivityFeedRow;
  now: Date;
}

// ==========================================
// ⚙️ LOGIC
// ==========================================

/**
 * One icon per category rather than one per action: the icon says what kind of event this is, the tag
 * beside the title says it in words, and the title says which one. The old profile feed drew a receipt
 * for every row - including the settlements it could not show at all (#662) - which is the defect this
 * replaces.
 */
const ICONS: Record<string, LucideIcon> = {
  expense_added: Receipt,
  expense_deleted: Receipt,
  settlement_recorded: ArrowLeftRight,
  settlement_initiated: ArrowLeftRight,
  settlement_approved: ArrowLeftRight,
  settlement_rejected: ArrowLeftRight,
  settlement_deleted: ArrowLeftRight,
  member_added: UserPlus,
  member_removed: Users,
  group_created: Users,
  group_updated: Settings2,
  ownership_transferred: Users,
};

/**
 * Literal catalogue keys, one per action, in a map rather than built at runtime: the catalogue guard
 * (#494) can only check a key it can read in the source, which is why the group feed carries the same
 * shape. An action the enum grows that is missing here falls through to the generic line.
 */
const ACTION_LABELS = {
  expense_added: "action.expenseAdded",
  expense_deleted: "action.expenseDeleted",
  settlement_recorded: "action.settlementRecorded",
  settlement_initiated: "action.settlementInitiated",
  settlement_approved: "action.settlementApproved",
  settlement_rejected: "action.settlementRejected",
  settlement_deleted: "action.settlementDeleted",
  member_added: "action.memberAdded",
  member_removed: "action.memberRemoved",
  group_created: "action.groupCreated",
  group_updated: "action.groupUpdated",
  ownership_transferred: "action.ownershipTransferred",
} as const;

type KnownAction = keyof typeof ACTION_LABELS;

/** The step word a collapsed settlement shows beside its time. */
const STEP_LABELS = {
  settlement_recorded: "step.recorded",
  settlement_initiated: "step.initiated",
  settlement_approved: "step.approved",
  settlement_rejected: "step.rejected",
  settlement_deleted: "step.cancelled",
} as const;

const CATEGORY: Record<KnownAction, "expense" | "settlement" | "group"> = {
  expense_added: "expense",
  expense_deleted: "expense",
  settlement_recorded: "settlement",
  settlement_initiated: "settlement",
  settlement_approved: "settlement",
  settlement_rejected: "settlement",
  settlement_deleted: "settlement",
  member_added: "group",
  member_removed: "group",
  group_created: "group",
  group_updated: "group",
  ownership_transferred: "group",
};

const TAG_LABELS = {
  expense: "tag.expense",
  settlement: "tag.settlement",
  group: "tag.group",
} as const;

// ==========================================
// 🎨 UI RENDER
// ==========================================
/**
 * One row: icon tile, title with its type tag, a line of detail, and the time at the end edge.
 *
 * A collapsed settlement shows its **step and time together** - "approved · 2h ago" - because the row
 * carries its latest step's timestamp, and a bare "3 days ago" on a settlement approved this morning
 * would be a lie. Every user-entered string is isolated in a `<bdi>` (#660): the expense name and the
 * group name both reach the layout that way.
 *
 * The title is the one thing a reader scans for, so it never ellipsizes. The title line wraps instead:
 * when the title needs the width, the type tag drops to the line below it rather than the title losing
 * characters to a "…". This showed up only in English at 390 - "Settlement approved" truncated to
 * "Settlement ap…" while Arabic at the same width and English at 1280 both fit - because the tag and
 * the right-edge time together take more of the row in English. Dropping the tag at narrow widths
 * would have hidden information the tag exists to carry; wrapping keeps all of it at every width and
 * needs no per-locale special case.
 */
export function ActivityRow({ row, now }: ActivityRowProps) {
  const t = useTranslations("activity");
  const locale = useLocale();
  const known = (Object.prototype.hasOwnProperty.call(ACTION_LABELS, row.action)
    ? row.action
    : null) as KnownAction | null;
  const Icon = ICONS[row.action] ?? Receipt;

  const amount = rowAmount(row, locale);
  // The expense's own name is what a reader recognises; the action label is the fallback.
  const expenseName = field(row.metadata, "expense_name");
  const title = expenseName ?? (known ? t(ACTION_LABELS[known]) : t("action.fallback"));

  const step =
    row.settlement_id && known && known in STEP_LABELS
      ? t(STEP_LABELS[known as keyof typeof STEP_LABELS])
      : null;

  return (
    <Link
      href={`/dashboard/groups/${row.group_id}`}
      className="flex items-start gap-3 px-1 py-3.5 transition-colors duration-200 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-text-primary/30"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-text-secondary">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words text-sm font-medium text-text-primary">
            <bdi>{title}</bdi>
          </span>
          <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-tertiary">
            {t(TAG_LABELS[known ? CATEGORY[known] : "group"])}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-text-tertiary">
          {row.group_name ? <bdi>{row.group_name}</bdi> : null}
          {amount ? <span className="ms-2 font-mono text-text-secondary">{amount}</span> : null}
        </span>
      </span>

      <span className="shrink-0 whitespace-nowrap text-end text-[10px] text-text-tertiary">
        {step ? `${step} · ` : null}
        {relativeTime(row.created_at, now, (key, values) =>
          t(key as "justNow", values)
        )}
      </span>
    </Link>
  );
}
