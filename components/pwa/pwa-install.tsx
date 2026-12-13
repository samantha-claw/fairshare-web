"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";

export interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

// #139 — the browser fires `beforeinstallprompt` once, and it can fire before React has hydrated.
// A listener attached on mount would miss it and the visitor would see no install action until the
// next page load. The inline script in the document head (app/layout.tsx) attaches first: it
// stashes the event on `window` and re-broadcasts a `fairshare:installprompt` event, so this module
// only ever reads a slot that the head script already filled.
const PROMPT_SLOT = "__fairshareInstallPrompt";
const PROMPT_EVENT = "fairshare:installprompt";

type PromptWindow = Window & { __fairshareInstallPrompt?: InstallPrompt | null };

export function readInstallPrompt(): InstallPrompt | null {
  if (typeof window === "undefined") return null;
  return (window as PromptWindow)[PROMPT_SLOT] ?? null;
}

export function clearInstallPrompt(): void {
  if (typeof window === "undefined") return;
  (window as PromptWindow)[PROMPT_SLOT] = null;
  window.dispatchEvent(new Event(PROMPT_EVENT));
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

// One registration point (root layout), so the worker is registered on every page. The install
// prompt itself is captured by the head script, not here.
export function PwaInstallRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/pwa-worker.js", { scope: "/" }).catch(() => {
      // Offline support is optional; a failed registration must not break the online app.
    });
  }, []);

  return null;
}

export function PwaInstallButton({ className }: { className?: string }) {
  const t = useTranslations("pwa");
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    const syncPrompt = () => setPrompt(readInstallPrompt());
    const media = window.matchMedia("(display-mode: standalone)");
    const syncStandalone = () => setStandalone(isStandalone());
    // The head script may have stashed the event before this component mounted, so read it now
    // and then follow every later change.
    syncPrompt();
    syncStandalone();
    window.addEventListener(PROMPT_EVENT, syncPrompt);
    media.addEventListener("change", syncStandalone);
    return () => {
      window.removeEventListener(PROMPT_EVENT, syncPrompt);
      media.removeEventListener("change", syncStandalone);
    };
  }, []);

  // Nothing to offer inside an installed window, or before the browser allows installing.
  if (!prompt || standalone) return null;
  return (
    <button
      type="button"
      onClick={() => {
        const current = prompt;
        clearInstallPrompt();
        void current.prompt().catch(() => {});
      }}
      className={className}
    >
      <Download className="h-4 w-4" aria-hidden />
      {t("install")}
    </button>
  );
}
