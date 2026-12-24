// components/ui/toast-container.tsx
"use client";

import { Check, X, AlertCircle, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Toast } from "@/hooks/use-toast";

// #544: the card follows the theme. It used to keep a light pastel wash in both, so a dark-theme user
// got a bright card over a dark page; it now takes `--surface` and `--text-primary` like every other
// surface in the app, and the meaning that the wash used to carry moves to the start edge and the icon.
//
// The three types keep their own colour, one step darker in light and one lighter in dark, measured on
// `--surface` in both themes - icon first, edge second, both clear of the floors (4.5:1 for the icon as
// a graphic, 3:1 for the edge as a boundary):
//   success  emerald-700 / dark:emerald-400
//   error    red-700     / dark:red-400
//   info     blue-700    / dark:blue-300
//
// `border-s-*` is the logical start edge, so the accent sits on the left in English and on the right in
// Arabic without a second rule. The wash is gone, so nothing here depends on it any more: with the
// surface themed, the icons flip with the theme again - that is the difference #525 could not make.
const ICONS = {
  success: <Check className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />,
  error: <AlertCircle className="h-4 w-4 text-red-700 dark:text-red-400" />,
  info: <Info className="h-4 w-4 text-blue-700 dark:text-blue-300" />,
};

const CARD = "border-border border-s-4 bg-surface text-text-primary";

const STYLES = {
  success: `${CARD} border-s-emerald-700 dark:border-s-emerald-400`,
  error: `${CARD} border-s-red-700 dark:border-s-red-400`,
  info: `${CARD} border-s-blue-700 dark:border-s-blue-300`,
};

interface ToastContainerProps {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  const t = useTranslations("toastContainer");
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed end-4 top-4 z-[200] space-y-2"
      role="region"
      aria-label={t("regionLabel")}
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="alert"
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg backdrop-blur-sm transition-all duration-300 ${STYLES[toast.type]}`}
        >
          {ICONS[toast.type]}
          <span className="flex-1 max-w-xs">{toast.message}</span>
          <button
            onClick={() => onDismiss(toast.id)}
            className="ms-2 rounded-full p-0.5 opacity-60 transition-opacity hover:opacity-100"
            aria-label={t("dismiss")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}