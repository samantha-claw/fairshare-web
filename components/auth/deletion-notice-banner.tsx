"use client";

// #226 — the deletion warning that outlives the session: shown once on the signed-out view after a
// deletion whose avatar cleanup failed. The message is the catalog string the flow already uses, so
// there is one wording in one place.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { consumeAvatarLeftNotice } from "@/lib/deletion-notice";

export function DeletionNoticeBanner() {
  const t = useTranslations();
  const [show, setShow] = useState(false);

  useEffect(() => {
    setShow(consumeAvatarLeftNotice());
  }, []);

  if (!show) return null;

  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
      <p>{t("deleteAccount.errors.avatarNotRemoved")}</p>
    </div>
  );
}
