// components/ui/toast-container.tsx
"use client";

import { Check, X, AlertCircle, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Toast } from "@/hooks/use-toast";

const ICONS = {
  success: <Check className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />,
  error: <AlertCircle className="h-4 w-4 text-red-500" />,
  info: <Info className="h-4 w-4 text-blue-500" />,
};

const STYLES = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border-red-200 bg-red-50 text-red-800",
  info: "border-blue-200 bg-blue-50 text-blue-800",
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