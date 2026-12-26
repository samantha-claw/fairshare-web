"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { formatStoredAmount } from "@/lib/money";
import { useToast } from "@/hooks/use-toast";
import { useTranslations, useLocale } from "next-intl";
import type { Group, Member } from "@/types/group";
import { CurrencySetting } from "./currency-setting";
import { DescriptionSetting } from "./description-setting";
import type { ArchiveGroupFailure } from "@/hooks/group/use-group-archive";

/**
 * #478 part 2: the row `transfer_group_ownership` returns for the new owner. Part 1's hook passes it
 * through untouched, so the confirmation below can name the person the database actually made the
 * owner rather than the one that was selected - the two differ when the list on screen is stale.
 */
export interface TransferOwnershipRow {
  group_id: string;
  new_owner_id: string;
  new_owner_username: string;
  new_owner_display_name: string | null;
}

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
  /** #478: the transfer is in flight; the picker and both of its buttons are disabled while it runs. */
  transferring: boolean;
  /** #478: the sentence the last transfer attempt was refused with, shown beside the control. */
  transferError?: string | null;
  /** #478: part 1's action. Resolves to the new owner's row, or null when the function refused. */
  onTransferOwnership: (newOwnerId: string) => Promise<TransferOwnershipRow | null>;
  onDeleteGroup: () => void;
  /** #477: the archive action is in flight; the control is disabled while it runs. */
  archiving: boolean;
  /** #477: the sentence the last archive attempt was refused with, shown beside the control. */
  archiveError?: ArchiveGroupFailure | null;
  /** #477: the owner's archive action; the group leaves the active list on success. */
  onArchiveGroup: () => void;
  /** #477: the group is already archived, so every writer in this modal is disabled. A modal left
   * open across an archive is the case that matters: the row changed under it, not the reader. */
  archived?: boolean;
  onLeaveGroup: () => void;
  /** #478: after a transfer this person is no longer the owner, so the page re-reads the group. */
  onTransferred?: () => void;
  /** #472: the currency change is saved here but owned by the page, which is what re-reads the group. */
  onCurrencyChanged?: () => void;
  /** #576: same shape for the description, which the group header renders from the page's row. */
  onDescriptionChanged?: () => void;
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
  transferring,
  transferError,
  onTransferOwnership,
  onDeleteGroup,
  archiving,
  archiveError,
  onArchiveGroup,
  archived = false,
  onLeaveGroup,
  onTransferred,
  onCurrencyChanged,
  onDescriptionChanged,
}: SettingsModalProps) {
  const t = useTranslations("groupSettings");
  const tGroups = useTranslations("groups");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  // #478: the picker's selection, whether the confirm sentence is showing, and whether the refusal on
  // screen still describes the selection. A refusal names one attempt - "you already own this group"
  // is about the person who was picked when it was raised - so changing the pick clears it rather than
  // leaving a sentence beside a control it is no longer about.
  const [transferTargetId, setTransferTargetId] = useState("");
  const [confirmingTransfer, setConfirmingTransfer] = useState(false);
  const [transferErrorCleared, setTransferErrorCleared] = useState(false);

  // #477: archiving cannot be undone - there is no un-archive RPC - so the control asks for the
  // group's name before it will act, the same way the delete control above does.
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [archiveConfirmText, setArchiveConfirmText] = useState("");

  // The RPC refuses CANNOT_TRANSFER_TO_SELF, and the picker cannot offer the owner in the first place.
  // Both are kept: the refusal still has its sentence and its test for a list that arrives stale, and
  // the picker simply does not ask the server a question it can answer itself.
  const transferCandidates = members.filter((member) => member.id !== group.owner_id);
  const transferTarget =
    transferCandidates.find((member) => member.id === transferTargetId) ?? null;
  // The same order the members tab uses: display name, then full name, then the handle.
  const memberLabel = (member: Member) => member.display_name || member.full_name || member.username;
  // #478: the option text carries the handle, and an `<option>` holds text only - no `<bdi>` is legal
  // inside it - so the handle is isolated with U+2066 (LRI) / U+2069 (PDI) instead. LRI rather than
  // FSI: a handle is left-to-right by definition and has no first strong character to resolve from,
  // which is the opposite of the display name beside it.
  //
  // Nothing else protects this. `tests/rtl-handle-bdi.test.ts` scans for a literal `@{`, and this line
  // reads `@${member.username}`, so the repo-wide guard does not see this site at all - it accepts the
  // isolate shape in catalogue strings for the same reason, but it does not reach here. What holds the
  // behaviour is the assertion in tests/settings-transfer-ownership.test.tsx that the rendered option
  // text contains the isolate. Do not delete it because a guard appears to cover this.
  //
  // #602/#606: one formatter names a person everywhere on this surface - the picker's options, the
  // confirm sentence and the success toast. They used to differ: the handle where a member is chosen,
  // only the name where the choice is committed, and only the name again in the sentence that reports
  // it afterwards. A display name is neither unique nor immutable, so all three could name the wrong
  // member, and the last two are the ones nobody can undo. One function is what stops them drifting.
  //
  // A row can arrive with a handle and no display name; the handle is then the whole label, in the
  // same shape the picker gives a member with no display name, rather than a name invented for it. A
  // row with neither (not a shape the function returns) yields an empty label rather than a guess.
  const personLabel = (name: string | null | undefined, username: string | null | undefined) => {
    const shown = name || username;
    if (!shown) return "";
    return username ? `${shown} (\u2066@${username}\u2069)` : shown;
  };
  const memberChoiceLabel = (member: Member) => personLabel(memberLabel(member), member.username);

  const handleClose = () => {
    onDeleteConfirmTextChange("");
    setTransferTargetId("");
    setConfirmingTransfer(false);
    setTransferErrorCleared(false);
    onClose();
  };

  const handleConfirmTransfer = async () => {
    if (!transferTarget) return;
    setTransferErrorCleared(false);
    const row = await onTransferOwnership(transferTarget.id);
    setConfirmingTransfer(false);
    // A refusal is already a sentence in `transferError`, beside the control it refused; there is
    // nothing to add here and the modal stays open so it can be read.
    if (!row) return;

    // Named from the row, not from the selection: this sentence reports what the database did, and the
    // row is why it exists. The label is the same one the picker offered and the confirm named, so the
    // person cannot be called one thing when the choice is made and another when it is reported.
    const newOwner = personLabel(row.new_owner_display_name, row.new_owner_username);
    // #473/#485 kept refusals out of toasts because the control that produced them is still on screen.
    // A success is the other case: the modal closes, so the control is gone and a sentence beside it
    // would close with it. The toast is what is left, and it is the same shape the account deletion
    // uses before it leaves the page.
    toast.success(t("transferDone", { name: `\u2068${newOwner}\u2069` }));
    onTransferred?.();
    handleClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t("modalTitle")}>
      {/* #477: this modal's content is taller than any viewport it opens in - the Danger Zone sat at
          y1195-1470 with the panel capped at 648px and nothing scrolling, so the archive control could
          not be reached at 720 or at 844. The column caps below the shell's `max-h-[90vh]` and the body
          below is the only thing that scrolls, so the header and the close button stay where they are
          while the reader scrolls to the bottom. Same shape as `expense-modal`. */}
      <div className="flex max-h-[85dvh] flex-col sm:max-h-[80dvh]">
      {/* ── Header ── */}
      <div className="shrink-0 border-b border-border px-6 pb-4 pt-6">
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
      <div className="flex-1 overflow-y-auto overscroll-contain custom-scrollbar px-6 py-6">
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

        {/* #576: the description is the group's own text, so its control sits beside the read-only
            name it belongs to rather than below the currency. Owner-only: #628 decided the rule and
            the function refuses everyone else, so offering the control to a member would offer an
            action that cannot succeed. */}
        {isOwner ? (
          <DescriptionSetting
            groupId={group.id}
            description={group.description ?? null}
            onChanged={onDescriptionChanged}
          />
        ) : null}

        {isOwner ? (
          <CurrencySetting groupId={group.id} currency={group.currency} onChanged={onCurrencyChanged} />
        ) : null}

        {/* #478: the owner's way out of a group that cannot be deleted - the guard's own hint - so it
            sits above the Danger Zone rather than inside it. The picker is built from the `members`
            prop the page already holds; nothing here reads the database. */}
        {isOwner ? (
          <div className="mb-6 rounded-xl border border-border bg-surface-2 p-5">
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
                  d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"
                />
              </svg>
              <h4 className="text-sm font-bold text-text-primary">{t("transferTitle")}</h4>
            </div>
            <p className="mb-4 text-xs text-text-secondary">{t("transferHelp")}</p>

            {transferCandidates.length === 0 ? (
              <p className="text-xs text-text-secondary">{t("transferNoCandidates")}</p>
            ) : (
              <>
                <label
                  htmlFor="group-transfer-owner"
                  className="mb-2 block text-xs font-medium text-text-secondary"
                >
                  {t("transferPickLabel")}
                </label>
                <select
                  id="group-transfer-owner"
                  value={transferTargetId}
                  onChange={(event) => {
                    setTransferTargetId(event.target.value);
                    setConfirmingTransfer(false);
                    setTransferErrorCleared(true);
                  }}
                  disabled={transferring}
                  className="mb-3 w-full rounded-lg border border-border bg-surface p-2.5 text-sm text-text-primary focus:border-text-secondary focus:outline-none focus:ring-1 focus:ring-text-secondary disabled:opacity-60"
                >
                  <option value="">{t("transferPickPlaceholder")}</option>
                  {transferCandidates.map((member) => (
                    <option key={member.id} value={member.id}>
                      {memberChoiceLabel(member)}
                    </option>
                  ))}
                </select>

                {/* #478: the refusal sits beside the control that produced it, the shape #473 and #485
                    gave the delete and leave refusals - not a toast that disappears mid-sentence. */}
                {transferError && !transferErrorCleared ? (
                  <p
                    role="alert"
                    className="mb-3 rounded-lg border border-negative/40 bg-negative-bg px-3 py-2 text-xs text-text-danger"
                  >
                    {transferError}
                  </p>
                ) : null}

                {confirmingTransfer && transferTarget ? (
                  <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
                    <p className="mb-3 text-xs text-text-secondary">
                      {/* #475: the name is a run inside a sentence, not an element of its own, so it
                          takes FSI/PDI (U+2068/U+2069) rather than `<bdi>`. LRI would force a Latin
                          name left-to-right and an Arabic one too, moving the wrong one's punctuation.
                          #602: the outer isolate starts on the display name and closes after the whole
                          label, and the handle keeps its own LRI/PDI nested inside - isolates nest, so
                          the handle stays left-to-right while the name still resolves by its own first
                          strong character. */}
                      {t("transferConfirm", {
                        name: `\u2068${memberChoiceLabel(transferTarget)}\u2069`,
                      })}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={handleConfirmTransfer}
                        disabled={transferring}
                        loading={transferring}
                        className="flex-1"
                      >
                        {transferring ? t("transferring") : t("transferConfirmButton")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmingTransfer(false)}
                        disabled={transferring}
                        className="flex-1"
                      >
                        {t("transferCancel")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => setConfirmingTransfer(true)}
                    disabled={archived || transferring || !transferTarget}
                    loading={transferring}
                    className="w-full"
                  >
                    {t("transferAction")}
                  </Button>
                )}
              </>
            )}
          </div>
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
              disabled={archived || deletingGroup || deleteConfirmText !== group.name}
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
            {/* #477: archiving is the route out of a group that holds settled money, so it sits under
                the delete control rather than in a menu of its own. It cannot be undone, so it is
                behind the same confirm the delete control uses: the warning says what stays and what
                is lost, and the button stays disabled until the group's name is typed. A person
                cannot reach the irreversible state without having read that it is irreversible. */}
            {confirmingArchive ? (
              <div className="mt-2 rounded-xl border border-negative/40 bg-negative/5 p-3">
                {/* The heading is the control's own label rather than a second string: the same words
                    name the action and head its confirm, so there is one phrase to translate and one
                    place it can drift from. */}
                <h4 className="mb-2 text-sm font-bold text-text-primary">{t("archiveGroup")}</h4>
                <p className="mb-3 text-xs text-text-secondary">{t("archiveWarning")}</p>
                <label
                  htmlFor="group-archive-confirm"
                  className="mb-2 block text-xs font-medium text-text-secondary"
                >
                  {/* #475: the name is interpolated into a sentence, so it is isolated with
                      U+2068 (FSI) / U+2069 (PDI) rather than `<bdi>`, for the reason the delete
                      label above gives. */}
                  {t("typeToArchive", { name: `\u2068${group.name}\u2069` })}
                </label>
                <input
                  id="group-archive-confirm"
                  type="text"
                  value={archiveConfirmText}
                  onChange={(e) => setArchiveConfirmText(e.target.value)}
                  placeholder={`\u2068${group.name}\u2069`}
                  className="mb-3 w-full rounded-lg border border-border bg-surface p-2.5 text-sm text-text-primary placeholder:text-text-tertiary focus:border-negative focus:outline-none focus:ring-1 focus:ring-negative"
                />
                <Button
                  variant="danger"
                  onClick={onArchiveGroup}
                  disabled={archived || archiving || archiveConfirmText !== group.name}
                  loading={archiving}
                  className="w-full"
                >
                  {archiving ? (
                    <span className="inline-flex items-center gap-2">
                      <Spinner className="h-4 w-4" /> {t("archiving")}
                    </span>
                  ) : (
                    t("archiveGroup")
                  )}
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingArchive(false);
                    setArchiveConfirmText("");
                  }}
                  className="mt-2 w-full text-xs font-medium text-text-secondary hover:text-text-primary"
                >
                  {tCommon("cancel")}
                </button>
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setConfirmingArchive(true)}
                disabled={archived || archiving}
                className="mt-2 w-full"
              >
                {t("archiveGroup")}
              </Button>
            )}
            {archiveError ? (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-negative/40 bg-negative/10 p-2.5 text-xs font-medium text-negative"
              >
                {/* Each sentence is a literal `t()` call rather than a key looked up from a map:
                    the catalogue scan in tests/translation-keys.test.ts resolves literals and cannot
                    resolve a computed key, so a map would move this into the pinned list of
                    unresolvable keys for no gain. */}
                {archiveError === "notOwner"
                  ? t("archiveFailedNotOwner")
                  : archiveError === "notFound"
                    ? t("archiveFailedNotFound")
                    : t("archiveFailed")}
              </p>
            ) : null}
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
              disabled={archived || leavingGroup || !canLeave}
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
      <div className="shrink-0 border-t border-border bg-surface-2 px-6 py-3">
        <Button variant="ghost" size="md" onClick={handleClose} className="w-full">
          {tCommon("close")}
        </Button>
      </div>
      </div>
    </Modal>
  );
}
