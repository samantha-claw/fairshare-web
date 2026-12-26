"use client";

import { useMemo, useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  allocate,
  allocateEqually,
  currencyExponent,
  formatMoney,
  fromMinorUnits,
} from "@/lib/money";
import { summarizeShares, type buildSharesDraft } from "@/lib/shares-edit";
import { parseAmountForCurrency, parseAmountInput } from "@/lib/amount-input";
import { Avatar } from "@/components/ui/avatar";
import { Banknote, Percent, Scale, Target, type LucideIcon } from "lucide-react";

// ─── Money and percentage text ───
// The split preview is read by the person splitting the bill, so its amounts are money in the group's
// currency and its percentages are percentages in their locale. Both used to be `toFixed` plus string
// concatenation, which hardcoded two decimals, never localised the digits and glued the symbol to the
// number with no space (#182).

/**
 * An amount as money, with the currency's own precision and the reader's digits.
 *
 * The amount is rounded to the currency's exponent here rather than handed to `toMinorUnits`, because
 * a computed share is not a decimal the user typed: 100 across three is 33.33333..., and an exact
 * split of 10.10 and 20.20 sums to 30.299999999999997. `toMinorUnits` rejects both as having more
 * precision than the currency holds, which threw during render and took the whole selector with it.
 * Rounding first also gets a zero-decimal currency right without a special case.
 */
export function moneyText(amount: number, currency: string, locale: string): string {
  const scale = 10 ** currencyExponent(currency);
  return formatMoney(Math.round(amount * scale), currency, locale);
}

/** The currency's symbol, for the prefix on the numeric inputs the user types into. */
export function currencySymbol(currency: string, locale: string): string {
  const parts = new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(0);
  return parts.find((part) => part.type === "currency")?.value ?? currency;
}

/** Percentage points (12.5 means 12.5%) the way the locale writes them. */
export function percentText(points: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(
    points / 100
  );
}

// ─── Types ───

export type SplitType = "equal" | "exact" | "percentage" | "shares";

interface Member {
  id: string;
  display_name?: string;
  username: string;
  avatar_url?: string;
}

export interface ComputedSplit {
  userId: string;
  amount: number;
  percentage: number;
  shares?: number;
}

interface SplitTypeSelectorProps {
  splitType: SplitType;
  onSplitTypeChange: (type: SplitType) => void;
  members: Member[];
  totalAmount: number;
  allocations: Map<string, number>;
  onAllocationChange: (userId: string, value: number) => void;
  selectedMembers: Set<string>;
  onSelectedMembersChange: (ids: Set<string>) => void;
  onComputedSplitsChange?: (splits: ComputedSplit[], isValid: boolean) => void;
  /** ISO code of the group currency, not a symbol: the formatter needs the code to know its precision. */
  currency?: string;
  sharesDraft?: ReturnType<typeof buildSharesDraft>;
}

// ─── Split type configuration (static, labels resolved inside component) ───

// Stage 4 monochrome, the follow-up to #347. These four carried saturated emoji - a scale, a money
// bag, a bar chart and a dartboard - which were the loudest colour left in the dialog once the
// category chips went neutral, and emoji do not follow the theme, the font weight or the RTL
// direction. Lucide glyphs inherit `currentColor`, so the selected chip still reads as selected and
// the unselected ones stay quiet.
const SPLIT_TYPE_VALUES: {
  value: SplitType;
  Icon: LucideIcon;
  labelKey: string;
  hintKey: string;
}[] = [
  { value: "equal", Icon: Scale, labelKey: "equal", hintKey: "equalHint" },
  { value: "exact", Icon: Banknote, labelKey: "exact", hintKey: "exactHint" },
  { value: "percentage", Icon: Percent, labelKey: "percent", hintKey: "percentHint" },
  { value: "shares", Icon: Target, labelKey: "shares", hintKey: "sharesHint" },
];

// ─── Helper: get member display name ───

const getName = (m: Member) => m.display_name || m.username;

// ═══════════════════════════════════════
// ██ SplitTypeSelector Component ██
// ═══════════════════════════════════════

export function SplitTypeSelector({
  splitType,
  onSplitTypeChange,
  members,
  totalAmount,
  allocations,
  onAllocationChange,
  selectedMembers,
  onSelectedMembersChange,
  onComputedSplitsChange,
  currency = "USD",
  sharesDraft,
}: SplitTypeSelectorProps) {
  const locale = useLocale();
  const t = useTranslations("splitSelector");
  const symbol = currencySymbol(currency, locale);
  const tCommon = useTranslations("common");
  // #291: the per-person fields keep the text the user typed, and the allocation only moves when that
  // text parses as an amount. Both pieces of state are keyed by member id.
  const [drafts, setDrafts] = useState<Map<string, string>>(new Map());
  const [invalidRows, setInvalidRows] = useState<Set<string>>(new Set());

  // Build SPLIT_TYPES with translated labels
  const SPLIT_TYPES = SPLIT_TYPE_VALUES.map((st) => ({
    ...st,
    label: t(st.labelKey),
    hint: t(st.hintKey),
  }));

  // ─── 1) Compute actual amounts per member ───
  const computed = useMemo(() => {
    const results: Map<string, number> = new Map();

    // #243: allocate in the currency's minor units through the same functions the server uses
    // (`expense-actions.ts` -> `planSplit` -> `allocateEqually`). Re-deriving the split here is how
    // the preview came to round in hundredths whatever the currency, and to give the leftover unit to
    // the first member selected while the server gave it to the lowest user id.
    const scale = 10 ** currencyExponent(currency);
    const totalMinor = Math.round(totalAmount * scale);
    const asAmount = (minor: number) => Number(fromMinorUnits(minor, currency));

    switch (splitType) {
      case "equal": {
        const selected = [...selectedMembers];
        if (selected.length === 0) break;
        for (const share of allocateEqually(totalMinor, selected)) {
          results.set(share.userId, asAmount(share.amountMinor));
        }
        break;
      }
      case "exact": {
        members.forEach((m) => {
          results.set(m.id, allocations.get(m.id) ?? 0);
        });
        break;
      }
      case "percentage": {
        // Basis points, so the weights are integers and the allocator decides the remainder. A
        // partial entry allocates in proportion to what is entered, as it did before.
        const parts = members
          .map((m) => ({ userId: m.id, weight: Math.round((allocations.get(m.id) ?? 0) * 100) }))
          .filter((part) => part.weight > 0);
        if (parts.length > 0) {
          for (const share of allocate(totalMinor, parts)) {
            results.set(share.userId, asAmount(share.amountMinor));
          }
        }
        break;
      }
      case "shares":
        for (const row of sharesDraft?.rows ?? []) results.set(row.userId, row.amount);
        break;
    }
    return results;
  }, [splitType, totalAmount, selectedMembers, allocations, members, sharesDraft, currency]);

  // ─── 2) Validation state ───
  const validation = useMemo(() => {
    const allocated = [...computed.values()].reduce((s, v) => s + v, 0);
    const inputTotal = [...allocations.values()].reduce(
      (s, v) => s + (v || 0),
      0
    );
    let isValid = false;
    let message = "";
    let status: "ok" | "warn" | "error" = "warn";

    switch (splitType) {
      case "equal": {
        isValid = selectedMembers.size > 0;
        if (!isValid) {
          message = t("selectAtLeastOne");
          status = "warn";
          break;
        }
        // The rows are not always equal: a remainder in the last place goes to one member, so the
        // hint must not claim a single per-person figure that is not everyone's (#182 review). It
        // reads the amounts the rows actually carry rather than recomputing a share.
        const shares = [...computed.values()];
        const smallest = Math.min(...shares);
        const largest = Math.max(...shares);
        message =
          smallest === largest
            ? `${moneyText(largest, currency, locale)}/${t("perPerson")}`
            : t("unevenSplitRange", {
                min: moneyText(smallest, currency, locale),
                max: moneyText(largest, currency, locale),
              });
        status = "ok";
        break;
      }
      case "exact":
        if (Math.abs(inputTotal - totalAmount) < 0.01) {
          isValid = true;
          message = t("fullyAllocated");
          status = "ok";
        } else if (inputTotal > totalAmount) {
          message = `${t("overBy")} ${moneyText(inputTotal - totalAmount, currency, locale)}`;
          status = "error";
        } else {
          message = `${moneyText(totalAmount - inputTotal, currency, locale)} ${t("remaining")}`;
          status = "warn";
        }
        break;
      case "percentage":
        if (Math.abs(inputTotal - 100) < 0.01) {
          isValid = true;
          message = t("hundredPercentAllocated");
          status = "ok";
        } else if (inputTotal > 100) {
          message = `${t("overBy")} ${percentText(inputTotal - 100, locale)}`;
          status = "error";
        } else {
          message = `${percentText(100 - inputTotal, locale)} ${t("remaining")}`;
          status = "warn";
        }
        break;
      case "shares": {
        const summary = summarizeShares(sharesDraft, totalAmount);
        isValid = summary !== null;
        message = summary
          ? `${summary.totalShares} ${t("shares")} · ${moneyText(summary.perShare, currency, locale)}/${t("share")}`
          : sharesDraft?.saved ? t("savedSharesMissing") : t("validSharesRequired");
        status = isValid ? "ok" : "warn";
        break;
      }
    }

    const progress =
      totalAmount > 0
        ? Math.min((allocated / totalAmount) * 100, 105)
        : 0;
    return { isValid, message, status, allocated, progress };
  }, [computed, allocations, splitType, totalAmount, selectedMembers, currency, locale, t, sharesDraft]);

  // ─── 3) Send computed results to parent ───
  useEffect(() => {
    if (!onComputedSplitsChange || splitType === "shares") return;
    const splits: ComputedSplit[] = members
      .filter((m) => (computed.get(m.id) ?? 0) > 0)
      .map((m) => ({
        userId: m.id,
        amount: computed.get(m.id) ?? 0,
        percentage:
          totalAmount > 0
            ? +(((computed.get(m.id) ?? 0) / totalAmount) * 100).toFixed(2)
            : 0,
        shares: allocations.get(m.id) ?? 0,
      }));
    onComputedSplitsChange(splits, validation.isValid);
  }, [computed, validation.isValid, splitType, allocations, members, onComputedSplitsChange, totalAmount]);

  // ─── 4) Handle type change with reset ───
  const handleTypeChange = useCallback(
    (type: SplitType) => {
      onSplitTypeChange(type);
      if (type === "equal") {
        // Select all members by default
        onSelectedMembersChange(new Set(members.map((m) => m.id)));
      } else {
        // Reset all values to zero, and the typed text with them, or the fields would keep showing
        // amounts that no longer exist in the allocation (#291).
        members.forEach((m) => onAllocationChange(m.id, 0));
        setDrafts(new Map());
        setInvalidRows(new Set());
        onSelectedMembersChange(new Set());
      }
    },
    [members, onSplitTypeChange, onSelectedMembersChange, onAllocationChange]
  );

  // ─── 5) Toggle member selection (equal mode only) ───
  const toggleMember = (userId: string) => {
    if (splitType !== "equal") return;
    const next = new Set(selectedMembers);
    if (next.has(userId)) {
      if (next.size <= 1) return; // keep at least one
      next.delete(userId);
    } else {
      next.add(userId);
    }
    onSelectedMembersChange(next);
  };

  const toggleAll = () => {
    if (selectedMembers.size === members.length) {
      onSelectedMembersChange(new Set([members[0].id]));
    } else {
      onSelectedMembersChange(new Set(members.map((m) => m.id)));
    }
  };

  // ─── 6) Safe value input handler ───
  // #291: this read `parseFloat(raw)`, so `1,50` - the comma decimal this app's Arabic users type -
  // became 1 and `12abc` became 12, and either one silently became the split that got saved. The
  // typed text is kept as it was typed, the row is marked when it does not parse, and the allocation
  // only moves on a value that is a real amount.
  const handleValueInput = (userId: string, raw: string) => {
    setDrafts((prev) => new Map(prev).set(userId, raw));

    // #299: an "exact" row is money in the group's currency, so its precision is the currency's. A
    // percentage row is a percentage and a shares row is a count - neither is money, and capping
    // either at the currency's exponent would refuse "12.5" percent in a yen group.
    const parsed =
      raw.trim() === ""
        ? 0
        : splitType === "exact"
          ? parseAmountForCurrency(raw, currency)
          : parseAmountInput(raw);
    // Shares are whole things, so a fractional count is refused the same way as trailing junk.
    const acceptable = parsed !== null && (splitType !== "shares" || Number.isInteger(parsed));

    setInvalidRows((prev) => {
      const next = new Set(prev);
      if (acceptable) next.delete(userId);
      else next.add(userId);
      return next;
    });

    if (acceptable) onAllocationChange(userId, parsed);
  };

  // ─── Style maps ───
  const statusColors = {
    ok: "text-emerald-700 bg-emerald-50 dark:bg-emerald-500/10 dark:text-emerald-400",
    warn: "text-amber-700 bg-amber-50",
    error: "text-red-700 bg-red-50",
  };
  const barColors = {
    ok: "bg-emerald-500",
    warn: "bg-text-primary",
    error: "bg-red-500",
  };

  // ═══════════════════════════════════
  // ██ JSX ██
  // ═══════════════════════════════════

  return (
    <div className="space-y-3">
      {/* ── 1) Split Type Tabs ── */}
      <div className="flex gap-1 rounded-xl bg-surface-2 p-1 overflow-x-auto">
        {SPLIT_TYPES.map((st) => (
          <button
            key={st.value}
            type="button"
            onClick={() => handleTypeChange(st.value)}
            title={st.hint}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-semibold transition-all whitespace-nowrap min-w-0 ${
              splitType === st.value
                ? "bg-surface text-text-primary shadow-sm"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {/* #348 review: JSX drops whitespace that contains a newline, so the emoji's literal
                space did not survive the swap to a component. `inline-flex items-center gap-1` with
                the label in a span is the same pattern the category chips one row above use, so the
                two rows of the same dialog agree instead of differing by one PR. */}
            <st.Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{st.label}</span>
          </button>
        ))}
      </div>

      {/* ── 2) Progress Bar + Status Message ── */}
      {totalAmount > 0 && (
        <div className="space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                barColors[validation.status]
              }`}
              style={{
                width: `${Math.min(validation.progress, 100)}%`,
              }}
            />
          </div>
          <div
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              statusColors[validation.status]
            }`}
          >
            {validation.status === "ok" && "✓ "}
            {validation.message}
          </div>
        </div>
      )}

      {/* ── 3) Select All Toggle (equal mode) ── */}
      {splitType === "equal" && (
        <div className="flex items-center justify-between px-1">
          <span className="text-xs text-text-secondary">
            {selectedMembers.size}/{members.length} {t("selected")}
          </span>
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs font-medium text-text-primary hover:text-indigo-700"
          >
            {selectedMembers.size === members.length
              ? t("deselectAll")
              : tCommon("selectAll")}
          </button>
        </div>
      )}

      {/* ── 4) Members List ── */}
      <div className="space-y-1.5 rounded-xl border border-border p-2">
        {members.map((m) => {
          const isSelected = selectedMembers.has(m.id);
          const memberAmount = computed.get(m.id) ?? 0;
          const name = getName(m);
          return (
            <div
              key={m.id}
              onClick={() => toggleMember(m.id)}
              className={`flex items-center gap-3 rounded-xl p-3 transition-all ${
                splitType === "equal"
                  ? "cursor-pointer hover:bg-surface-2"
                  : "bg-surface-2"
              } ${
                splitType === "equal" && isSelected
                  ? "bg-indigo-50/60 ring-1 ring-indigo-200"
                  : ""
              }`}
            >
              {/* Avatar with check badge */}
              <div className="relative">
                <Avatar src={m.avatar_url} name={name} size="md" />
                {splitType === "equal" && (
                  <div
                    className={`absolute -bottom-0.5 -end-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-surface text-[8px] transition-all ${
                      isSelected
                        ? "bg-[#111111] text-white dark:bg-[#F0F0F0] dark:text-[#111111]"
                        : "bg-border text-transparent"
                    }`}
                  >
                    ✓
                  </div>
                )}
              </div>

              {/* Name + computed amount */}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">
                  {/* #660: a member's name, rendered as the whole text of a line. */}
                  <bdi>{name}</bdi>
                </p>
                {(memberAmount > 0 || (splitType === "shares" && computed.has(m.id))) && totalAmount > 0 && (
                  <p className="text-xs text-text-tertiary">
                    {moneyText(memberAmount, currency, locale)}
                    {splitType !== "equal" && splitType !== "exact" && (
                      <span className="ms-1">
                        ({percentText((memberAmount / totalAmount) * 100, locale)})
                      </span>
                    )}
                  </p>
                )}
              </div>

              {/* Right side: display amount or input field */}
              {splitType === "equal" ? (
                isSelected && totalAmount > 0 && (
                  <span className="text-sm font-semibold text-text-primary">
                    {moneyText(memberAmount, currency, locale)}
                  </span>
                )
              ) : (
                <div className="flex items-center gap-1.5">
                  {splitType === "exact" && (
                    <span className="text-xs text-text-tertiary">
                      {symbol}
                    </span>
                  )}
                  <input
                    // #291: a text field with a decimal keypad, so the raw string reaches the parser
                    // intact. A `type="number"` field hands back an empty string for a comma decimal
                    // in some browsers, which read as 0 and cleared the row without a word.
                    type="text"
                    inputMode="decimal"
                    aria-label={splitType === "shares" ? t("sharesFor", { name }) : undefined}
                    aria-invalid={invalidRows.has(m.id) || undefined}
                    value={
                      drafts.get(m.id) ??
                      (allocations.get(m.id) ? String(allocations.get(m.id)) : "")
                    }
                    onChange={(e) => handleValueInput(m.id, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    placeholder={
                      splitType === "percentage"
                        ? "%"
                        : splitType === "shares"
                        ? (sharesDraft?.saved && sharesDraft.valid
                            ? sharesDraft.rows.find((row) => row.userId === m.id)?.shares?.toString()
                            : undefined)
                        : "0.00"
                    }
                    className={`w-20 sm:w-24 rounded-lg border px-2 sm:px-3 py-2 text-end text-sm font-mono outline-none transition-colors focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 ${
                      invalidRows.has(m.id)
                        ? "border-red-400 bg-surface"
                        : (allocations.get(m.id) ?? 0) > 0
                        ? "border-indigo-300 bg-surface"
                        : "border-border bg-surface"
                    }`}
                  />
                  {splitType === "percentage" && (
                    <span className="text-xs text-text-tertiary">%</span>
                  )}
                  {splitType === "shares" && (
                    <span className="text-xs text-text-tertiary">×</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* #291: a value that did not parse is not saved, so the screen says so instead of leaving the
          row looking like it was accepted. */}
      {invalidRows.size > 0 && (
        <p className="px-1 text-xs font-medium text-text-danger">{t("invalidAmount")}</p>
      )}

      {/* ── 5) Summary Footer ── */}
      {totalAmount > 0 && (
        <div className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-2.5 text-xs">
          <div className="space-y-0.5">
            <div className="text-text-tertiary">{t("allocated")}</div>
            <div
              className={`font-semibold ${
                validation.isValid
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-text-secondary"
              }`}
            >
              {moneyText(validation.allocated, currency, locale)}
            </div>
          </div>
          <div className="h-6 w-px bg-border" />
          <div className="space-y-0.5 text-end">
            <div className="text-text-tertiary">{t("total")}</div>
            <div className="font-semibold text-text-primary">
              {moneyText(totalAmount, currency, locale)}
            </div>
          </div>
          {validation.allocated < totalAmount - 0.01 && (
            <>
              <div className="h-6 w-px bg-border" />
              <div className="space-y-0.5 text-end">
                <div className="text-text-tertiary">{t("remaining")}</div>
                <div className="font-semibold text-text-danger">
                  {moneyText(totalAmount - validation.allocated, currency, locale)}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
