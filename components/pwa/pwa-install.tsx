"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

// One registration point (root layout) and one visible trigger (landing header),
// so the worker is registered on every page but the button only appears once.
let deferredPrompt: InstallPrompt | null = null;
const promptListeners = new Set<(prompt: InstallPrompt | null) => void>();

function publishPrompt(prompt: InstallPrompt | null) {
  deferredPrompt = prompt;
  promptListeners.forEach((listener) => listener(prompt));
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function PwaInstallRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;

    function onPrompt(event: Event) {
      event.preventDefault();
      publishPrompt(event as InstallPrompt);
    }
    function onInstalled() {
      publishPrompt(null);
    }
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    navigator.serviceWorker.register("/pwa-worker.js", { scope: "/" }).catch(() => {
      // Offline support is optional; a failed registration must not break the online app.
    });
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}

export function PwaInstallButton({ className }: { className?: string }) {
  const t = useTranslations("pwa");
  const [prompt, setPrompt] = useState<InstallPrompt | null>(deferredPrompt);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    promptListeners.add(setPrompt);
    const media = window.matchMedia("(display-mode: standalone)");
    const sync = () => setStandalone(isStandalone());
    sync();
    media.addEventListener("change", sync);
    return () => {
      promptListeners.delete(setPrompt);
      media.removeEventListener("change", sync);
    };
  }, []);

  // Nothing to offer inside an installed window, or before the browser allows installing.
  if (!prompt || standalone) return null;
  return (
    <button
      type="button"
      onClick={() => {
        publishPrompt(null);
        void prompt.prompt().catch(() => {});
      }}
      className={className}
    >
      <Download className="h-4 w-4" aria-hidden />
      {t("install")}
    </button>
  );
}
