"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/providers/toast-provider";
import { DeleteAccountDialog } from "./_components/delete-account-dialog";
import { Settings, Mail, Lock, AlertTriangle, Loader2, Eye, EyeOff, Check, Shield } from "lucide-react";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";

// ── Skeleton ────────────────────────────────────────────
function PageSkeleton() {
  return (
    <div className="min-h-screen bg-surface">
      <div className="mx-auto max-w-3xl animate-pulse px-4 py-10 sm:px-6">
        <div className="mb-8 flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-surface-2" />
          <div className="space-y-2">
            <div className="h-8 w-40 rounded bg-surface-2" />
            <div className="h-4 w-56 rounded bg-surface-2" />
          </div>
        </div>
        {[1, 2, 3].map((i) => (
          <div key={i} className="mb-6 h-52 rounded-2xl bg-surface-2/40" />
        ))}
      </div>
    </div>
  );
}

// ── Password Input ──────────────────────────────────────
function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  disabled,
  ariaDescribedBy,
}: {
  id: string;
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  disabled: boolean;
  ariaDescribedBy?: string;
}) {
  const t = useTranslations();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="new-password"
        aria-describedby={ariaDescribedBy}
        className="w-full rounded-xl border border-border bg-surface py-2.5 ps-4 pe-11 text-sm text-text-primary shadow-sm transition-all duration-200 placeholder:text-text-tertiary focus:border-text-secondary focus:outline-none focus:ring-2 focus:ring-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        className="absolute end-3 top-1/2 -translate-y-1/2 text-text-tertiary transition-colors hover:text-text-secondary"
        aria-label={show ? t("auth.login.hidePassword") : t("auth.login.showPassword")}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────
export default function SettingsPage() {
  const router = useRouter();
  const t = useTranslations();
  // #183: the nine toasts below were English literals on every locale, on an otherwise translated
  // screen. They come from the catalog now, in the same `toasts` namespace the rest of the app uses.
  const tToast = useTranslations("toasts.settings");
  const toast = useToast();
  const supabase = createClient();

  // ── Auth state ──────────────────────────────────
  const [loading, setLoading] = useState(true);
  const [userEmail, setUserEmail] = useState("");
  const [username, setUsername] = useState("");

  // ── Email form ──────────────────────────────────
  const [newEmail, setNewEmail] = useState("");
  const [isUpdatingEmail, setIsUpdatingEmail] = useState(false);

  // ── Password form ───────────────────────────────
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // ── Load user data ──────────────────────────────
  useEffect(() => {
    let cancelled = false;
    async function loadUser() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (cancelled) return;
      if (error || !user) {
        router.replace("/login");
        return;
      }
      setUserEmail(user.email ?? "");
      const { data: profile } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", user.id)
        .single();
      if (cancelled) return;
      setUsername(profile?.username ?? user.email ?? "confirm-delete");
      setLoading(false);
    }
    loadUser();
    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  // ── Email update handler ────────────────────────
  const handleEmailUpdate = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = newEmail.trim().toLowerCase();
      if (!trimmed) {
        toast.error(tToast("emailRequired"));
        return;
      }
      if (trimmed === userEmail.toLowerCase()) {
        toast.error(tToast("emailAlreadyCurrent"));
        return;
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmed)) {
        toast.error(tToast("emailInvalid"));
        return;
      }
      setIsUpdatingEmail(true);
      try {
        const { error } = await supabase.auth.updateUser({
          email: trimmed,
        });
        if (error) {
          // #203: the provider's own wording is not written for our users and can change without
          // us noticing, so the screen shows a sentence the app owns and the raw message goes to the
          // console for whoever debugs it.
          console.error("Email update failed:", error);
          toast.error(tToast("emailUpdateFailed"));
        } else {
          toast.success(tToast("emailConfirmationSent"));
          setNewEmail("");
        }
      } catch {
        toast.error(tToast("unexpectedError"));
      } finally {
        setIsUpdatingEmail(false);
      }
    },
    [newEmail, userEmail, supabase, toast, tToast]
  );

  // ── Password update handler ─────────────────────
  const handlePasswordUpdate = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (newPassword.length < 8) {
        toast.error(tToast("passwordTooShort"));
        return;
      }
      if (newPassword !== confirmPassword) {
        toast.error(tToast("passwordsDoNotMatch"));
        return;
      }
      setIsUpdatingPassword(true);
      try {
        const { error } = await supabase.auth.updateUser({
          password: newPassword,
        });
        if (error) {
          // #203: same rule as the email handler above.
          console.error("Password update failed:", error);
          toast.error(tToast("passwordUpdateFailed"));
        } else {
          toast.success(tToast("passwordUpdated"));
          setNewPassword("");
          setConfirmPassword("");
        }
      } catch {
        toast.error(tToast("unexpectedError"));
      } finally {
        setIsUpdatingPassword(false);
      }
    },
    [newPassword, confirmPassword, supabase, toast, tToast]
  );

  // ── Loading state ───────────────────────────────
  if (loading) return <PageSkeleton />;

  // ── Password validation hints ───────────────────
  const passwordLongEnough = newPassword.length >= 8;
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  return (
    <div className="min-h-screen bg-surface md:pb-10">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        {/* ── Page Header ────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 flex items-center gap-4"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-text-primary shadow-lg">
            <Settings className="h-7 w-7 text-surface" />
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tight text-text-primary sm:text-4xl">
              {t('settings.title')}
            </h1>
            <p className="text-sm text-text-secondary">
              {t('settings.subtitle')}
            </p>
          </div>
        </motion.div>

        <div className="space-y-6">
          {/* ═══════════════════════════════════════════
              SECTION 1 — Change Email
          ═══════════════════════════════════════════ */}
          <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm"
          >
            <div className="border-b border-border px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-2">
                  <Mail className="h-5 w-5 text-text-primary" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-text-primary">{t('settings.emailSection')}</h2>
                  <p className="text-xs text-text-secondary">
                    {t('settings.currently')}: <span className="font-medium text-text-primary">{userEmail}</span>
                  </p>
                </div>
              </div>
            </div>
            <form onSubmit={handleEmailUpdate} className="px-6 py-5">
              <div className="space-y-3">
                <div>
                  <label htmlFor="new-email" className="mb-1.5 block text-sm font-semibold text-text-primary">
                    {t('settings.newEmailLabel')}
                  </label>
                  <input
                    id="new-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder={t('settings.newEmailPlaceholder')}
                    disabled={isUpdatingEmail}
                    autoComplete="email"
                    className="w-full rounded-xl border border-border bg-surface px-4 py-2.5 text-sm text-text-primary shadow-sm transition-all duration-200 placeholder:text-text-tertiary focus:border-text-secondary focus:outline-none focus:ring-2 focus:ring-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                <div className="flex items-start gap-2 rounded-lg bg-surface-2 p-3">
                  <Mail className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-text-secondary" />
                  <p className="text-xs text-text-secondary">
                    {t('settings.emailConfirmationNote')}
                  </p>
                </div>
              </div>
              <div className="mt-5 flex justify-end">
                <button
                  type="submit"
                  disabled={isUpdatingEmail || !newEmail.trim()}
                  className="inline-flex items-center gap-2 rounded-xl bg-text-primary px-5 py-2.5 text-sm font-semibold text-surface shadow-sm transition-all duration-200 hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-text-secondary active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                >
                  {isUpdatingEmail ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t('settings.sending')}
                    </>
                  ) : (
                    <>
                      <Mail className="h-4 w-4" />
                      {t('settings.updateEmail')}
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.section>

          {/* ═══════════════════════════════════════════
              SECTION 2 — Push Notifications: deliberately not rendered
          ═══════════════════════════════════════════
              The switch offered a feature that cannot work. The browser can now receive a push
              (#341) and a rotated subscription is reconciled (#342), but nothing can send one:
              `web-push` is imported nowhere, there is no sender and no VAPID private key, and the
              owner's decision is that no secrets are issued this sprint.

              So the switch is hidden rather than deleted. Hiding stops the app offering something
              that only fails; deleting would throw away the receive path, the rotation listener and
              #240's delete fix, all of which the post-sprint push work should start from rather than
              re-fix. `components/notification-settings.tsx` and its tests stay for that issue.

              Restoring it is this block plus the import. */}

          {/* ═══════════════════════════════════════════
              SECTION 3 — Change Password
          ═══════════════════════════════════════════ */}
          <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm"
          >
            <div className="border-b border-border px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-2">
                  <Lock className="h-5 w-5 text-text-primary" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-text-primary">{t('settings.passwordSection')}</h2>
                  <p className="text-xs text-text-secondary">
                    {t('settings.passwordSubtitle')}
                  </p>
                </div>
              </div>
            </div>
            <form onSubmit={handlePasswordUpdate} className="px-6 py-5">
              <div className="space-y-4">
                <div>
                  <label htmlFor="new-password" className="mb-1.5 block text-sm font-semibold text-text-primary">
                    {t('settings.newPasswordLabel')}
                  </label>
                  <PasswordInput
                    id="new-password"
                    value={newPassword}
                    onChange={setNewPassword}
                    placeholder={t('settings.newPasswordPlaceholder')}
                    disabled={isUpdatingPassword}
                    ariaDescribedBy="password-requirements"
                  />
                </div>
                <div>
                  <label htmlFor="confirm-password" className="mb-1.5 block text-sm font-semibold text-text-primary">
                    {t('settings.confirmPasswordLabel')}
                  </label>
                  <PasswordInput
                    id="confirm-password"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    placeholder={t('settings.confirmPasswordPlaceholder')}
                    disabled={isUpdatingPassword}
                    ariaDescribedBy="password-requirements"
                  />
                </div>
                {/* Validation hints */}
                <div id="password-requirements" aria-live="polite" className="space-y-1.5 rounded-lg bg-surface-2 p-3">
                  <p className="mb-1 text-xs font-semibold text-text-secondary">{t('settings.requirements')}:</p>
                  <div className="flex items-center gap-2">
                    <div
                      className={`flex h-4 w-4 items-center justify-center rounded-full transition-colors ${
                        passwordLongEnough ? "bg-positive-bg text-positive" : "bg-surface-2 text-text-tertiary"
                      }`}
                    >
                      {passwordLongEnough ? (
                        <Check className="h-2.5 w-2.5" />
                      ) : (
                        <span className="h-1 w-1 rounded-full bg-current" />
                      )}
                    </div>
                    <span className={`text-xs ${passwordLongEnough ? "text-positive" : "text-text-secondary"}`}>
                      {t('settings.min8Chars')}
                    </span>
                    <span className="sr-only">
                      {passwordLongEnough ? t('settings.requirementMet') : t('settings.requirementNotMet')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div
                      className={`flex h-4 w-4 items-center justify-center rounded-full transition-colors ${
                        passwordsMatch ? "bg-positive-bg text-positive" : "bg-surface-2 text-text-tertiary"
                      }`}
                    >
                      {passwordsMatch ? (
                        <Check className="h-2.5 w-2.5" />
                      ) : (
                        <span className="h-1 w-1 rounded-full bg-current" />
                      )}
                    </div>
                    <span id="password-match-hint" className={`text-xs ${passwordsMatch ? "text-positive" : "text-text-secondary"}`}>
                      {t('settings.passwordsMatch')}
                    </span>
                    <span className="sr-only">
                      {passwordsMatch ? t('settings.requirementMet') : t('settings.requirementNotMet')}
                    </span>
                  </div>
                </div>
              </div>
              <div className="mt-5 flex justify-end">
                <button
                  type="submit"
                  disabled={isUpdatingPassword || !passwordLongEnough || !passwordsMatch}
                  className="inline-flex items-center gap-2 rounded-xl bg-text-primary px-5 py-2.5 text-sm font-semibold text-surface shadow-sm transition-all duration-200 hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-text-secondary active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                >
                  {isUpdatingPassword ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t('settings.updating')}
                    </>
                  ) : (
                    <>
                      <Shield className="h-4 w-4" />
                      {t('settings.updatePassword')}
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.section>

          {/* ═══════════════════════════════════════════
              SECTION 3 — Danger Zone
          ═══════════════════════════════════════════ */}
          <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="overflow-hidden rounded-2xl border border-negative/30 bg-surface shadow-sm"
          >
            <div className="border-b border-negative/20 bg-negative-bg/50 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-negative-bg">
                  <AlertTriangle className="h-5 w-5 text-negative" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-text-primary">{t('settings.dangerZone')}</h2>
                  <p className="text-xs text-text-secondary">{t('settings.dangerSubtitle')}</p>
                </div>
              </div>
            </div>
            <div className="px-6 py-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-text-primary">{t('settings.deleteAccount')}</h3>
                  <p className="mt-0.5 text-xs text-text-secondary">
                    {t('settings.deleteAccountDesc')}
                  </p>
                </div>
                <div className="flex-shrink-0">
                  <DeleteAccountDialog username={username} />
                </div>
              </div>
            </div>
          </motion.section>
        </div>
      </div>
    </div>
  );
}
