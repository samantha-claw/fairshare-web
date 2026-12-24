"use client";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { formatStoredAmount } from "@/lib/money";
import { useTranslations, useLocale } from "next-intl";
import type { Group, Member } from "@/types/group";
import { CurrencySetting } from "./currency-setting";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  group: Group;
  members: Member[];
  isOwner: boolean;
  canLeave: boolean;
  myNetBalance: number;
  deleteConfirmText: string;
  onDeleteConfirmTextChange: (text: string) => void;
  deletingGroup: boolean;
  /** #473: the sentence the last delete attempt was refused with, shown beside the control. */
  deleteError?: string | null;
  leavingGroup: boolean;
  /** #485: the sentence the last leave attempt was refused with, shown beside the button. */
  leaveError?: string | null;
  onDeleteGroup: () => void;
  onLeaveGroup: () => void;
  /** #472: the currency change is saved here but owned by the page, which is what re-reads the group. */
  onCurrencyChanged?: () => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  group,
  members,
  isOwner,
  canLeave,
  myNetBalance,
  deleteConfirmText,
  onDeleteConfirmTextChange,
  deletingGroup,
  deleteError,
  leavingGroup,
  leaveError,
  onDeleteGroup,
  onLeaveGroup,
  onCurrencyChanged,
}: SettingsModalProps) {
  const t = useTranslations("groupSettings");
  const tGroups = useTranslations("groups");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const handleClose = () => {
    onDeleteConfirmTextChange("");
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t("modalTitle")}>
      {/* ── Header ── */}
      <div className="border-b border-border px-6 pb-4 pt-6">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-text-primary">{t("modalTitle")}</h3>
          <button
            onClick={handleClose}
            className="rounded-md p-1 text-text-tertiary hover:bg-surface-2 hover:text-text-secondary"
          >
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className="px-6 py-6">
        {/* Group Info */}
        <div className="mb-6 rounded-lg border border-border bg-surface-2 p-4">
          <p className="text-sm text-text-secondary">{tGroups("groupNameLabel")}</p>
          {/* #537: the same name as the group header, and the same defect - a name whose bracket sits at
              the start of a Latin run has that bracket resolved to the far end of the run by the RTL
              paragraph around it, so `[E2E] UI check` read `UI check [E2E]`. `<bdi>` isolates the run
              and nothing else; the paragraph keeps its own direction. */}
          <p className="text-lg font-semibold text-text-primary">
            <bdi>{group.name}</bdi>
          </p>
          {!isOwner ? (
            <p className="mt-1 text-xs text-text-tertiary">
              {t("currencyReadOnly", { code: group.currency })}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-text-tertiary">
            {t("createdInfo", {
              date: new Date(group.created_at).toLocaleDateString(locale),
              members: members.length,
            })}
          </p>
        </div>

        {isOwner ? (
          <CurrencySetting groupId={group.id} currency={group.currency} onChanged={onCurrencyChanged} />
        ) : null}

        {isOwner ? (
          <div className="rounded-xl border border-border bg-surface-2 p-5">
            <div className="mb-3 flex items-center gap-2">
              <svg
                className="h-5 w-5 text-negative"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                />
              </svg>
              <h4 className="text-sm font-bold text-text-primary">{t("dangerZone")}</h4>
            </div>
            <p className="mb-4 text-xs text-text-secondary">
              {t("deleteWarning")}
            </p>
            <label htmlFor="group-delete-confirm" className="mb-2 block text-xs font-medium text-text-secondary">
              {/* #475: the same name in the same RTL paragraph, but this one is interpolated into a
                  sentence rather than sitting in an element of its own, so there is no element to put
                  an attribute on. U+2068 (FSI) / U+2069 (PDI) isolate the name as one run and let it
                  resolve by its own first strong character - the job `<bdi>` does in JSX, and why it
                  is FSI and not LRI (U+2066): LRI forces left-to-right, which fixes a Latin name and
                  forces an Arabic one, moving its bracket to the wrong end. Without either, the
                  bracket moves. They are invisible in a diff and are the fix, not stray bytes. */}
              {t("typeToConfirm", { name: `\u2068${group.name}\u2069` })}
            </label>
            {/* #537: the placeholder is an attribute value, not an element, so it takes the isolate
                characters rather than `<bdi>` - the same FSI/PDI pair as the label above, for the same
                reason. Without them the field's own prompt reads `UI check 23 Dec [E2E]`. */}
            <input
              id="group-delete-confirm"
              type="text"
              value={deleteConfirmText}
              onChange={(e) => onDeleteConfirmTextChange(e.target.value)}
              placeholder={`\u2068${group.name}\u2069`}
              className="mb-3 w-full rounded-lg border border-border bg-surface p-2.5 text-sm text-text-primary placeholder:text-text-tertiary focus:border-negative focus:outline-none focus:ring-1 focus:ring-negative"
            />
            {deleteError ? (
              <p
                role="alert"
                className="mb-3 rounded-lg border border-negative/40 bg-negative/10 p-2.5 text-xs font-medium text-negative"
              >
                {deleteError}
              </p>
            ) : null}
            <Button
              variant="danger"
              onClick={onDeleteGroup}
              disabled={deletingGroup || deleteConfirmText !== group.name}
              loading={deletingGroup}
              className="w-full"
            >
              {deletingGroup ? (
                <span className="inline-flex items-center gap-2">
                  <Spinner className="h-4 w-4" /> {t("deleting")}
                </span>
              ) : (
                t("deletePermanently")
              )}
            </Button>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-surface-2/50 p-5">
            <div className="mb-3 flex items-center gap-2">
              <svg
                className="h-5 w-5 text-text-secondary"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9"
                />
              </svg>
              <h4 className="text-sm font-bold text-text-primary">{t("leaveGroup")}</h4>
            </div>

            {!canLeave ? (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-surface px-3 py-2.5">
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                  />
                </svg>
                <p className="text-xs text-text-secondary">
                  {t("settleFirst")}{" "}
                  {myNetBalance > 0
                    ? t("settleFirstOwed", { amount: formatStoredAmount(myNetBalance, group.currency, locale) })
                    : t("settleFirstOwe", { amount: formatStoredAmount(Math.abs(myNetBalance), group.currency, locale) })}
                </p>
              </div>
            ) : leaveError ? null : (
              // #485 review: this sentence and a refusal cannot both be true. When the server has just
              // refused the leave, the gate said settled and the server said otherwise, so keeping "you
              // can leave this group" above the alert gives the reader two answers, the wrong one first.
              // The alert carries the reason; the settled sentence steps aside for it.
              <p className="mb-4 text-xs text-text-secondary">
                {t("canLeave")}
              </p>
            )}

            {leaveError ? (
              <p role="alert" className="mb-2 rounded-lg border border-negative/40 bg-negative-bg px-3 py-2 text-xs text-text-danger">
                {leaveError}
              </p>
            ) : null}

            <Button
              variant="danger"
              onClick={onLeaveGroup}
              disabled={leavingGroup || !canLeave}
              loading={leavingGroup}
              className="w-full"
              title={!canLeave ? t("settleFirstTitle") : undefined}
            >
              {leavingGroup ? (
                <span className="inline-flex items-center gap-2">
                  <Spinner className="h-4 w-4" /> {t("leaving")}
                </span>
              ) : (
                t("leaveGroup")
              )}
            </Button>
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div className="border-t border-border bg-surface-2 px-6 py-3">
        <Button variant="ghost" size="md" onClick={handleClose} className="w-full">
          {tCommon("close")}
        </Button>
      </div>
    </Modal>
  );
}
