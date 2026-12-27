"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import { useState, useCallback } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import type { GroupInvite } from "@/types/group";
import {
  X,
  Copy,
  Check,
  Download,
  Share2,
  Wallet,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";

// ==========================================
// 🧩 TYPES
// ==========================================
interface QRShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  value: string;
  title: string;
  subtitle?: string;
  type?: "group" | "profile";
  isOwner?: boolean;
  /** #34/#268: the owner's resting invite state. `null` for anyone who is not the owner. */
  invite?: GroupInvite | null;
  onResetToken?: () => Promise<void>;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function QRShareModal({
  isOpen,
  onClose,
  value,
  title,
  subtitle,
  type = "group",
  isOwner = false,
  invite = null,
  onResetToken,
}: QRShareModalProps) {
  const [copied, setCopied] = useState(false);
  // #562: the failure line, shown for the same span as the confirmation and cleared on the next try.
  const [copyFailed, setCopyFailed] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);

  // ── i18n ─────────────────────────────────────────────
  const t = useTranslations("qrShareModal");
  const locale = useLocale();
  // A link is shown only when one exists. Without a token there is nothing to encode, copy or share,
  // so the modal shows the resting state instead of a link that cannot join.
  const hasLink = Boolean(value);

  // ── Copy link ────────────────────────────────────────
  const handleCopy = useCallback(async () => {
    setCopyFailed(false);
    // #562: the button says Copied only when the copy actually happened. It used to be set on both
    // paths, so a refused clipboard write and a failed fallback both reported success - and this is
    // the one action the modal exists for, so a false confirmation sends the wrong link or none.
    const confirmCopied = () => {
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };

    const reportCopyFailed = () => {
      setCopied(false);
      setCopyFailed(true);
      setTimeout(() => setCopyFailed(false), 2000);
    };

    // The Clipboard API is absent entirely on an insecure origin, which is not a hypothetical state:
    // the write is skipped and the textarea path is the only route.
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        confirmCopied();
        return;
      } catch {
        // Refused: fall through to the textarea path rather than reporting success.
      }
    }

    const textarea = document.createElement("textarea");
    textarea.value = value;
    document.body.appendChild(textarea);
    textarea.select();
    // `execCommand` returns false when it fails, and that boolean is the only signal it gives.
    const copiedByFallback = document.execCommand("copy");
    document.body.removeChild(textarea);
    if (copiedByFallback) {
      confirmCopied();
    } else {
      reportCopyFailed();
    }
  }, [value]);

  // ── Download QR ──────────────────────────────────────
  const handleDownload = useCallback(() => {
    if (!qrRef.current) return;
    const svg = qrRef.current.querySelector("svg");
    if (!svg) return;

    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const img = new Image();

    img.onload = () => {
      canvas.width = 1024;
      canvas.height = 1024;
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 1024, 1024);
        ctx.drawImage(img, 112, 112, 800, 800);
      }
      const pngUrl = canvas.toDataURL("image/png");
      const downloadLink = document.createElement("a");
      downloadLink.download = `fairshare-${type}-qr.png`;
      downloadLink.href = pngUrl;
      downloadLink.click();
    };

    img.src =
      "data:image/svg+xml;base64," +
      btoa(unescape(encodeURIComponent(svgData)));
  }, [type]);

  // ── Native share ─────────────────────────────────────
  const handleNativeShare = useCallback(async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: t("shareTitle", { name: title }),
          text: subtitle || t("shareTextFallback", { name: title }),
          url: value,
        });
      } catch {
        // User cancelled
      }
    } else {
      handleCopy();
    }
  }, [title, subtitle, value, handleCopy, t]);

  // ── Reset token ──────────────────────────────────────
  const handleResetToken = useCallback(async () => {
    if (!onResetToken) return;
    setResetting(true);
    try {
      await onResetToken();
      setResetSuccess(true);
      setShowResetConfirm(false);
      setTimeout(() => setResetSuccess(false), 3000);
    } catch (err) {
      console.error("Reset token error:", err);
    } finally {
      setResetting(false);
    }
  }, [onResetToken]);

  // ── Close handler ────────────────────────────────────
  // If reset confirm is showing, dismiss it first instead of closing the modal
  const handleClose = useCallback(() => {
    if (showResetConfirm) {
      setShowResetConfirm(false);
      return;
    }
    // Reset internal state for next open
    setShowResetConfirm(false);
    setResetting(false);
    setResetSuccess(false);
    onClose();
  }, [showResetConfirm, onClose]);

  // #354: two owner paths that used to share one condition. `canReset` is whether this viewer may
  // mint a link at all; `showResetButton` is whether the inline "Reset invite link" trigger makes
  // sense, which needs a link to reset. Gating the confirmation panel on the second one meant that
  // an owner with an ACTIVE invite but no token in hand clicked "Create Invite Link", the handler
  // asked for confirmation, and nothing rendered, because the panel required a link that did not
  // exist yet. The panel follows the first condition.
  const canReset = Boolean(isOwner && type === "group" && onResetToken);
  const showResetButton = canReset && hasLink;
  const expiryLabel = invite?.expires_at
    ? new Date(invite.expires_at).toLocaleDateString(locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "";

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={title} maxWidth="sm">
      {/* ── Header ── */}
      {/* Stage 4 monochrome: this was a saturated indigo→blue or purple→pink gradient with white
          text on top, which is the loudest thing in a group page every member opens. A neutral
          surface with the app's own text tokens keeps the header distinct by shape and spacing
          instead of by hue. */}
      <div className="relative border-b border-border bg-surface-2 px-6 pb-12 pt-6">
        <button
          onClick={handleClose}
          className="absolute end-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-surface/60 text-text-secondary backdrop-blur-sm transition-colors hover:bg-surface hover:text-text-primary"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface">
            <Wallet className="h-5 w-5 text-text-primary" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-text-primary">{title}</h2>
            {/* A handle starts with "@" and must stay left-to-right even here, while a group's
                subtitle ("3 members · USD", in Arabic) must follow the page. Deciding per subtitle
                keeps both callers right without a second prop. */}
            {subtitle && (
              <p className="truncate text-sm text-text-secondary">
                {subtitle.startsWith("@") ? <bdi dir="ltr">{subtitle}</bdi> : subtitle}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── QR Code, or the resting state when no link exists ── */}
      {hasLink ? (
        <div className="relative z-10 -mt-6 px-6">
          <div
            ref={qrRef}
            className="mx-auto flex w-fit items-center justify-center rounded-2xl border-4 border-border bg-surface p-5 shadow-lg"
          >
            <QRCodeSVG
              value={value}
              size={200}
              level="H"
              includeMargin
              bgColor="#ffffff"
              // Fixed on purpose, and it must stay fixed. This is a dark indigo on a white card,
              // which is what a camera needs to read the code. Tokenising it to `text-primary`
              // would render a light-on-dark code in the dark theme: some phones read that, some
              // do not, and the failure looks like a broken invite rather than a theme change.
              fgColor="#1e1b4b"
            />
          </div>
        </div>
      ) : (
        <div className="relative z-10 -mt-6 px-6">
          <div className="rounded-2xl border border-border bg-surface p-5 text-center shadow-lg">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-surface-2">
              <ShieldAlert className="h-6 w-6 text-text-secondary" />
            </div>
            <p className="text-sm leading-relaxed text-text-secondary">
              {isOwner
                ? invite?.active
                  ? t("activeLinkUntil", { date: expiryLabel })
                  : t("noActiveLink")
                : t("managedByOwner")}
            </p>
            {isOwner && onResetToken && (
              <Button
                onClick={() => (invite?.active ? setShowResetConfirm(true) : handleResetToken())}
                disabled={resetting}
                loading={resetting}
                className="mt-4 w-full"
              >
                {!resetting && <RefreshCw className="h-4 w-4" />}
                {resetting ? t("resetting") : t("createLink")}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ── Reset Success Toast ── */}
      {resetSuccess && (
        <div className="mx-6 mt-4 flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2.5 transition-all">
          <Check className="h-4 w-4 shrink-0 text-positive" />
          <p className="text-xs font-medium text-text-secondary">
            {t("resetSuccess")}
          </p>
        </div>
      )}

      {/* ── URL Preview ── */}
      {hasLink && (
      <div className="mx-6 mt-4">
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2.5">
          <p className="flex-1 truncate text-xs text-text-secondary">{value}</p>
          <button
            onClick={handleCopy}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all ${
              copied
                ? "bg-positive/10 text-positive"
                : "bg-surface-2 text-text-secondary hover:bg-surface"
            }`}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* #562: a polite live region, mounted at rest and filled on failure. */}
        <p
          role="status"
          aria-live="polite"
          className={copyFailed ? "mt-2 text-xs font-medium text-text-secondary" : ""}
        >
          {copyFailed ? t("copyFailed") : null}
        </p>
      </div>
      )}

      {/* ── Reset Invite Link (Owner Only) ── */}
      {showResetButton && !showResetConfirm && (
        <div className="mx-6 mt-3">
          <button
            onClick={() => setShowResetConfirm(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface py-2.5 text-xs font-semibold text-negative transition-all hover:bg-surface-2 active:scale-[0.99]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("resetButton")}
          </button>
        </div>
      )}

      {/* ── Reset Confirmation Panel ── */}
      {canReset && showResetConfirm && (
        <div className="mx-6 mt-3">
          <div className="rounded-2xl border border-border bg-surface-2 p-4">
            <div className="mb-3 flex items-start gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-surface">
                <ShieldAlert className="h-4 w-4 text-negative" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-text-primary">
                  {t("resetConfirmTitle")}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">
                  {t("resetConfirmBody")}
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowResetConfirm(false)}
                disabled={resetting}
                className="flex-1"
              >
                {t("resetCancel")}
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleResetToken}
                disabled={resetting}
                loading={resetting}
                className="flex-1"
              >
                {!resetting && <RefreshCw className="h-3.5 w-3.5" />}
                {resetting ? t("resetting") : t("resetConfirm")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ── Action Buttons ── */}
      {hasLink && (
      <div className="flex gap-2 px-6 pb-6 pt-4">
        <Button variant="secondary" onClick={handleCopy} className="flex-1">
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? t("copied") : t("copyLink")}
        </Button>

        <Button
          variant="secondary"
          onClick={handleDownload}
          title={t("downloadQr")}
          className="w-12 shrink-0 px-0"
          aria-label={t("downloadQr")}
        >
          <Download className="h-4 w-4" />
        </Button>

        <Button variant="primary" onClick={handleNativeShare} className="flex-1">
          <Share2 className="h-4 w-4" />
          {t("share")}
        </Button>
      </div>
      )}
    </Modal>
  );
}