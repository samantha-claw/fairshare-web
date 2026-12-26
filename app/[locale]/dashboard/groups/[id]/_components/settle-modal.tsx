"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import type { FormEvent } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { Modal } from "@/components/ui/modal";
import { useTranslations } from "next-intl";
import type { Member } from "@/types/group";

// ==========================================
// 🧩 TYPES
// ==========================================
interface SettleModalProps {
  isOpen: boolean;
  onClose: () => void;
  otherMembers: Member[];
  settleReceiver: string;
  onReceiverChange: (id: string) => void;
  settleAmount: string;
  onAmountChange: (amount: string) => void;
  currency: string;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function SettleModal({
  isOpen,
  onClose,
  otherMembers,
  settleReceiver,
  onReceiverChange,
  settleAmount,
  onAmountChange,
  currency,
  submitting,
  onSubmit,
}: SettleModalProps) {
  const t = useTranslations("settleModal");

  // #386: this sheet used to be hand-rolled, which is why it was the one dialog on the group page
  // with no `role`, no `aria-modal` and no accessible name, in either language. It now renders inside
  // the shared `Modal`, the primitive the other four sheets on this page already use, so the dialog
  // semantics come from one place instead of being written here by hand. The content below is
  // unchanged; the presentation is the primitive's bottom sheet rather than the floating card this
  // file used to draw.
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("title")}>
      {/* The hand-rolled wrapper was `overflow-y-auto`, so a short viewport could scroll to the
          buttons. The primitive caps the dialog at 100dvh and does not scroll it, and it locks the
          page scroll while open, so without a scrolling region the send button is unreachable once a
          mobile keyboard halves the viewport.

          The cap is deliberately below the card's, not equal to it. `expense-modal`, the other form
          sheet on this page, uses the same pair. Equal caps would still overflow on a device with a
          home indicator, because the card's own `env(safe-area-inset-bottom)` padding sits inside its
          border-box height while this region would be sized to the whole of it. */}
      <div className="max-h-[85dvh] overflow-y-auto overscroll-contain px-6 pb-6 pt-6 sm:max-h-[80dvh]">
        <div className="mb-1 flex items-center gap-2">
          <span className="text-2xl">🤝</span>
          <h3 className="text-xl font-bold text-text-primary">{t("title")}</h3>
        </div>
        <p className="text-sm text-text-secondary">{t("description")}</p>

        <form onSubmit={onSubmit} className="mt-6 space-y-5">
          <div>
            <label className="mb-2 block text-sm font-medium text-text-primary">{t("whoPaying")}</label>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-border bg-surface-2 p-2">
              {otherMembers.length === 0 ? (
                <p className="p-3 text-center text-sm text-text-tertiary">{t("noMembers")}</p>
              ) : (
                otherMembers.map((m) => (
                  <label
                    key={m.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg p-2.5 transition-colors ${
                      settleReceiver === m.id ? "bg-blue-50 ring-1 ring-blue-300" : "hover:bg-surface-2"
                    }`}
                  >
                    <input
                      type="radio"
                      name="settle-receiver"
                      value={m.id}
                      checked={settleReceiver === m.id}
                      onChange={() => onReceiverChange(m.id)}
                      className="h-4 w-4 border-gray-300 text-text-primary focus:ring-blue-500"
                    />
                    <Avatar src={m.avatar_url} name={m.display_name || m.username} size="sm" />
                    <div className="min-w-0">
                      {/* #660: a member's name is user-entered, and this one is a fallback chain rather
                          than a bare `{x.name}` - the shape the first sweep could not see. */}
                      <p className="truncate text-sm font-medium text-text-primary">
                        <bdi>{m.display_name || m.full_name || m.username}</bdi>
                      </p>
                      <p className="truncate text-xs text-text-secondary"><bdi dir="ltr">@{m.username}</bdi></p>
                    </div>
                  </label>
                ))
              )}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-text-primary">{t("amount")}</label>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-sm text-text-tertiary">{currency}</span>
              <input
                type="number"
                required
                step="0.01"
                min="0.01"
                placeholder="0.00"
                className="w-full rounded-xl border border-border py-3 pe-3 ps-14 font-mono text-lg focus:border-text-secondary focus:outline-none focus:ring-1 focus:ring-text-secondary"
                value={settleAmount}
                onChange={(e) => onAmountChange(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5">
            <svg className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
            </svg>
            <p className="text-xs text-blue-700">
              {t("info")}
            </p>
          </div>

          <div className="flex gap-3 border-t border-border pt-4">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl bg-surface-2 py-3 text-sm font-medium text-text-primary hover:bg-gray-200">{t("cancel")}</button>
            <button
              type="submit"
              disabled={submitting || !settleReceiver || !settleAmount}
              className="flex-1 rounded-xl bg-green-600 py-3 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <span className="inline-flex items-center gap-2"><Spinner className="h-4 w-4" /> {t("sending")}</span>
              ) : (
                t("send")
              )}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
