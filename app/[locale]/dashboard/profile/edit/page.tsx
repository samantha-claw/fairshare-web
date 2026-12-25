"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useTranslations } from "next-intl";
import {
  useProfileEdit,
  USERNAME_TAKEN,
  AVATAR_CANNOT_CONVERT,
  AVATAR_DELETE_FAILED,
  AVATAR_INVALID_TYPE,
  AVATAR_TOO_LARGE,
  PROFILE_LOAD_FAILED,
  PROFILE_UPDATE_FAILED,
} from "@/hooks/use-profile-edit";
import { Spinner } from "@/components/ui/spinner";
import { Avatar } from "@/components/ui/avatar";
import { AVATAR_ACCEPT } from "@/lib/avatar-file";
import { createClient } from "@/lib/supabase/client";
import { useUsernameAvailability } from "@/hooks/use-username-availability";
import { USERNAME_PATTERN } from "@/lib/username-availability";
import {
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  countCharacters,
  pasteGuard,
} from "@/lib/validations";
import { generateCandidates } from "@/hooks/use-auth";
import {
  User,
  AtSign,
  Type,
  Image,
  FileText,
  Save,
  ArrowLeft,
  RotateCcw,
  Check,
  AlertCircle,
  Sparkles,
  Shield,
  Camera,
  Trash2,
} from "lucide-react";

// ==========================================
// 🧩 TYPES
// ==========================================

interface InputFieldProps {
  fieldName: string;
  label: string;
  icon: React.ElementType;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
  hint?: string;
  required?: boolean;
  /** The bound, in code points: what the counter prints and what the schema enforces. */
  maxLength?: number;
  /** The `maxlength` attribute, when it has to differ from the bound. See the comment on the input. */
  cap?: number;
  /**
   * #649: what the counter counts. `profileEditSchema` trims `display_name` and `username` before it
   * measures them against the bound, and leaves `full_name` and `bio` untrimmed, so a counter that
   * always counts the raw value prints room the schema then refuses. Required rather than defaulted:
   * a default would be wrong for half the fields and the next field would inherit it silently.
   */
  countUnit: "raw" | "trimmed";
  type?: "text" | "url";
  disabled?: boolean;
}

// ==========================================
// ⚙️ LOGIC — Reusable Input Component
// ==========================================

function InputField({
  fieldName,
  label,
  icon: Icon,
  value,
  onChange,
  placeholder,
  error,
  hint,
  required = false,
  maxLength,
  cap,
  countUnit,
  type = "text",
  disabled = false,
}: InputFieldProps) {
  // #643: the guard is the default and the username is the documented exception - an exception that is
  // visible at its call site rather than a default that is silently wrong for the next astral field.
  const fieldCap = maxLength === undefined ? undefined : (cap ?? pasteGuard(maxLength));

  return (
    <div>
      <label htmlFor={fieldName} className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
          {label}
          {required && <span className="text-rose-700 dark:text-rose-400">*</span>}
        </span>
        {maxLength && (
          <span
            // #297: no warning colour - it compared `length > maxLength` under a `maxLength`, so it
            // could never fire, and a danger colour here would show the error signal with nothing wrong.
            className="text-[10px] font-medium text-text-tertiary"
          >
            {countCharacters(countUnit === "trimmed" ? value.trim() : value)}/{maxLength}
          </span>
        )}
      </label>

      <div className="relative">
        <div className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2">
          <Icon
            className={`h-4 w-4 ${
              error ? "text-rose-700 dark:text-rose-400" : "text-text-tertiary"
            }`}
          />
        </div>
        <input
          id={fieldName}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          // #550: the counter was the only reader of `maxLength` - the field itself never carried it, so
          // the browser let a user type past the cap the counter printed and the save-time schema
          // enforced. Forwarding it closes the keyboard route; the schema check stays for the rest.
          //
          // #643: what is forwarded is `cap`, and `cap` defaults to `pasteGuard(bound)`, because an
          // HTML maxlength is counted in UTF-16 code units while the bound is code points - at 50 the
          // field refused 25 emoji and the counter read 50/50 there. The guard is the default so that a
          // field taking astral text gets the safe cap by doing nothing; the username is the one field
          // that opts out, explicitly, because its charset is ASCII-only and the guard would have
          // nothing to protect.
          maxLength={fieldCap}
          disabled={disabled}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? `${fieldName}-error` : undefined}
          className={`block w-full rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder-gray-400 transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
            error
              ? "border-rose-300 focus:border-rose-400 focus:ring-negative"
              : "border-border focus:border-text-secondary focus:ring-text-secondary"
          }`}
        />
      </div>

      {error && (
        <p
          id={`${fieldName}-error`}
          role="alert"
          className="mt-1.5 flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400"
        >
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
      {hint && !error && (
        <p className="mt-1.5 text-xs text-text-tertiary">{hint}</p>
      )}
    </div>
  );
}

function TextAreaField({
  fieldName,
  label,
  icon: Icon,
  value,
  onChange,
  placeholder,
  error,
  hint,
  maxLength,
  cap,
  countUnit,
}: {
  fieldName: string;
  label: string;
  icon: React.ElementType;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
  hint?: string;
  maxLength?: number;
  cap?: number;
  /** #649: see `InputFieldProps.countUnit` - the same bound, measured the way the schema measures it. */
  countUnit: "raw" | "trimmed";
}) {
  const fieldCap = maxLength === undefined ? undefined : (cap ?? pasteGuard(maxLength));

  return (
    <div>
      <label htmlFor={fieldName} className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
          {label}
        </span>
        {maxLength && (
          <span
            // #297: no warning colour - it compared `length > maxLength` under a `maxLength`, so it
            // could never fire, and a danger colour here would show the error signal with nothing wrong.
            className="text-[10px] font-medium text-text-tertiary"
          >
            {countCharacters(countUnit === "trimmed" ? value.trim() : value)}/{maxLength}
          </span>
        )}
      </label>

      <div className="relative">
        <div className="pointer-events-none absolute start-4 top-3.5">
          <Icon
            className={`h-4 w-4 ${
              error ? "text-rose-700 dark:text-rose-400" : "text-text-tertiary"
            }`}
          />
        </div>
        <textarea
          id={fieldName}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          // #550: same as the input above - the prop reached the counter and never the element.
          // #643: and the same rule, including the guard default: 250 units is 125 emoji, not 250.
          maxLength={fieldCap}
          rows={3}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? `${fieldName}-error` : undefined}
          className={`block w-full resize-none rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder-gray-400 transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 ${
            error
              ? "border-rose-300 focus:border-rose-400 focus:ring-negative"
              : "border-border focus:border-text-secondary focus:ring-text-secondary"
          }`}
        />
      </div>

      {error && (
        <p
          id={`${fieldName}-error`}
          role="alert"
          className="mt-1.5 flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400"
        >
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
      {hint && !error && (
        <p className="mt-1.5 text-xs text-text-tertiary">{hint}</p>
      )}
    </div>
  );
}

// ==========================================
// 🎨 UI RENDER — SKELETON
// ==========================================

function EditSkeleton() {
  return (
    <div className="mx-auto max-w-2xl animate-pulse px-4 py-8 sm:px-6">
      <div className="mb-8 h-6 w-40 rounded-lg bg-gray-200" />
      <div className="rounded-3xl border border-border bg-surface p-8 shadow-sm">
        <div className="mb-8 flex justify-center">
          <div className="h-32 w-32 rounded-full bg-gray-200" />
        </div>
        <div className="space-y-6">
          <div className="h-12 rounded-2xl bg-surface-2" />
          <div className="h-12 rounded-2xl bg-surface-2" />
          <div className="h-12 rounded-2xl bg-surface-2" />
          <div className="h-24 rounded-2xl bg-surface-2" />
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 🎨 UI RENDER — PAGE
// ==========================================

export default function EditProfilePage() {
  const e = useProfileEdit();
  // #452: the field states the rule, so the form enforces it before the write rather than after it.
  // The same pattern the signup form uses, so the two cannot drift.
  const usernameMalformed =
    e.formData.username.trim().length > 0 &&
    !USERNAME_PATTERN.test(e.formData.username.trim().toLowerCase());

  // #366 — the username field checks while typing, the way the signup form does. The hook is given
  // the name the form loaded so the person's own username reads as "own" rather than "taken": the
  // availability question answers false for it, because the row it finds is theirs.
  const supabase = createClient();
  const usernameCheck = useUsernameAvailability(supabase, e.originalUsername ?? null, generateCandidates);
  const t = useTranslations("profileEdit");
  // The catalog sentence for a taken name already exists for signup; the rename path reuses it so
  // the two surfaces cannot drift apart.
  const tAuth = useTranslations("auth.register");

  if (e.loading) return <EditSkeleton />;

  const displayName =
    e.formData.display_name || e.formData.full_name || e.formData.username || "User";

  // Resolve the avatar source: local preview, else the saved URL. A missing photo is drawn locally
  // by <Avatar> as initials, so no name is ever put into a third-party image URL.
  const resolvedAvatarSrc = e.avatarPreviewUrl || e.formData.avatar_url.trim();

  // Determine if user has a photo (either a pending file or a saved URL)
  const hasPhoto =
    e.avatarFile !== null ||
    (!e.avatarRemoved && e.formData.avatar_url.trim().length > 0);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
      {/* ── Back Button ──────────────────────────── */}
      <button
        onClick={e.handleCancel}
        className="mb-6 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-text-secondary transition-all hover:bg-surface hover:text-text-primary hover:shadow-sm"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
        {t("backToProfile")}
      </button>

      {/* ── Main Form Card ───────────────────────── */}
      <div className="relative overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
        {/* Decorative Background */}
        <div className="absolute -right-20 -top-20 h-56 w-56 rounded-full bg-gradient-to-br from-surface-2/50 to-border/30 blur-3xl" />
        <div className="absolute -bottom-16 -left-16 h-40 w-40 rounded-full bg-gradient-to-tr from-surface-2/30 to-border/20 blur-2xl" />

        {/* Header Banner */}
        <div className="relative bg-gradient-to-br from-text-primary via-text-secondary to-border px-8 pb-20 pt-8">
          {/* Decorative */}
          <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-surface/10 blur-xl" />
          <div className="absolute bottom-4 left-1/4 h-16 w-16 rounded-full bg-purple-400/15 blur-lg" />

          <div className="relative flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface/20 backdrop-blur-sm">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">{t("title")}</h1>
              <p className="text-sm text-text-secondary">
                {t("subtitle")}
              </p>
            </div>
          </div>
        </div>

        {/* ── Clickable Avatar with Camera Overlay ── */}
        <div className="relative flex flex-col items-center">
          {/* Hidden file input */}
          <input
            ref={e.fileInputRef}
            type="file"
            accept={AVATAR_ACCEPT}
            className="hidden"
            onChange={(ev) => {
              const file = ev.target.files?.[0] ?? null;
              if (file) e.handleAvatarSelect(file);
            }}
          />

          <button
            type="button"
            onClick={e.triggerFileInput}
            className="group -mt-16 relative rounded-full bg-surface p-2 shadow-xl transition-all duration-200 hover:shadow-2xl focus:outline-none focus:ring-4 focus:ring-text-secondary"
            aria-label={t("changeProfilePhoto")}
          >
            <Avatar
              src={resolvedAvatarSrc || undefined}
              name={displayName}
              size="3xl"
              className="transition-all duration-200 group-hover:brightness-75"
            />
            {/* Camera overlay */}
            <div className="absolute inset-2 flex items-center justify-center rounded-full bg-black/0 transition-all duration-200 group-hover:bg-black/20">
              <Camera className="h-8 w-8 text-white opacity-0 drop-shadow-lg transition-all duration-200 group-hover:opacity-100" />
            </div>
          </button>

          {/* Change / Remove buttons */}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={e.triggerFileInput}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-text-primary transition-all hover:bg-surface-2"
            >
              <Camera className="h-3.5 w-3.5" />
              {t("changePhoto")}
            </button>

            {hasPhoto && (
              <button
                type="button"
                onClick={e.handleAvatarRemove}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 transition-all hover:bg-rose-50 dark:hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("removePhoto")}
              </button>
            )}
          </div>

          {/* Avatar error */}
          {e.errors.avatar_url && (
            <p className="mt-2 flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-3 w-3" />
              {/* #415: every message the picker can produce is a code, so every one of them gets
                  its sentence from the catalogue. The raw fallback stays for a string we did not
                  write, which is the same shape the general banner uses. */}
              {e.errors.avatar_url === AVATAR_DELETE_FAILED
                ? t("avatarDeleteFailed")
                : e.errors.avatar_url === AVATAR_CANNOT_CONVERT
                  ? t("avatarCannotConvert")
                  : e.errors.avatar_url === AVATAR_INVALID_TYPE
                    ? t("avatarInvalidType")
                    : e.errors.avatar_url === AVATAR_TOO_LARGE
                      ? t("avatarTooLarge")
                      : e.errors.avatar_url}
            </p>
          )}
        </div>

        {/* Form */}
        <form onSubmit={e.handleSave} className="relative px-6 pb-8 pt-4 sm:px-8">
          {/* General Error */}
          {e.errors.general && (
            <div className="mb-6 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3">
              <AlertCircle className="h-4 w-4 flex-shrink-0 text-rose-700" />
              <p className="text-sm font-medium text-rose-700">
                {/* #400: only our own sentences reach this line. A code we know gets its sentence,
                    and anything else - a stray string, an exception that slipped through - gets the
                    generic one rather than being printed. */}
                {e.errors.general === PROFILE_UPDATE_FAILED
                  ? t("profileUpdateFailed")
                  : e.errors.general === PROFILE_LOAD_FAILED
                  ? t("profileLoadFailed")
                  : t("profileSaveFailed")}
              </p>
            </div>
          )}

          {/* Success Message */}
          {e.saveSuccess && (
            <div className="mb-6 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/15 px-4 py-3">
              <Check className="h-4 w-4 flex-shrink-0 text-emerald-700 dark:text-emerald-400" />
              <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                {t("successMessage")}
              </p>
            </div>
          )}

          <div className="space-y-5">
            {/* Display Name */}
            <InputField
              fieldName="display_name"
              label={t("displayName")}
              icon={Type}
              value={e.formData.display_name}
              onChange={(v) => e.updateField("display_name", v)}
              placeholder={t("displayNamePlaceholder")}
              error={e.errors.display_name}
              hint={t("displayNameHint")}
              required
              maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
              // #649: the schema trims before it measures, so the counter does too - 50 characters
              // followed by spaces reads 50/50 and saves, instead of 53/50 on a value that is legal.
              countUnit="trimmed"
            />

            {/* Username */}
            <InputField
              fieldName="username"
              label={t("username")}
              icon={AtSign}
              value={e.formData.username}
              onChange={(v) => {
                e.updateField("username", v);
                usernameCheck.check(v);
              }}
              placeholder={t("usernamePlaceholder")}
              error={
                e.errors.username === USERNAME_TAKEN
                  ? tAuth("usernameTaken")
                  : usernameMalformed
                  ? tAuth("usernameFormatHint")
                  : e.errors.username
              }
              hint={t("usernameHint")}
              required
              maxLength={PROFILE_USERNAME_MAX_LENGTH}
              // #643: the one field that opts out of the paste guard. The username alphabet is
              // lowercase letters, digits and underscores - `USERNAME_CHARSET` is built from the one
              // string, and the database's `username_charset_ok` matches the same shape - so no astral
              // character can reach this field, units equal code points, and the guard would protect
              // against nothing. The bound is the honest cap here.
              cap={PROFILE_USERNAME_MAX_LENGTH}
              // #649: `username` is trimmed by the schema's preprocess before `.max`, so the counter
              // counts the trimmed value as well.
              countUnit="trimmed"
            />

            {usernameCheck.status === "checking" && (
              <p className="text-[11px] text-text-tertiary">{tAuth("usernameChecking")}</p>
            )}
            {usernameCheck.status === "available" && (
              <div className="flex items-center gap-1.5">
                <Check className="h-3 w-3 text-positive" />
                <p className="text-[11px] text-positive">{tAuth("usernameAvailable")}</p>
              </div>
            )}
            {usernameCheck.status === "error" && (
              <div className="flex items-center gap-1.5">
                <AlertCircle className="h-3 w-3 text-negative" />
                <p className="text-[11px] text-negative">{tAuth("usernameError")}</p>
              </div>
            )}
            {usernameCheck.status === "taken" && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <AlertCircle className="h-3 w-3 text-negative" />
                  <p className="text-[11px] text-negative">{tAuth("usernameTaken")}</p>
                </div>
                {usernameCheck.suggestions.length > 0 && (
                  <div className="rounded-xl border border-border bg-surface-2 p-3">
                    <div className="mb-2 flex items-center gap-1.5">
                      <Sparkles className="h-3 w-3 text-text-primary" />
                      <p className="text-[11px] font-medium text-text-secondary">
                        {tAuth("availableAlternatives")}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {usernameCheck.suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => {
                            e.updateField("username", suggestion);
                            usernameCheck.choose();
                          }}
                          className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-all hover:bg-surface-2 hover:shadow-sm active:scale-95"
                        >
                          <bdi dir="ltr">@{suggestion}</bdi>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Full Name */}
            <InputField
              fieldName="full_name"
              label={t("fullName")}
              icon={User}
              value={e.formData.full_name}
              onChange={(v) => e.updateField("full_name", v)}
              placeholder={t("fullNamePlaceholder")}
              error={e.errors.full_name}
              maxLength={PROFILE_FULL_NAME_MAX_LENGTH}
              // #649: `full_name` has no `.trim()` in the schema, so the bound applies to the raw
              // value and the counter has to count the raw value.
              countUnit="raw"
            />

            {/* Bio */}
            <TextAreaField
              fieldName="bio"
              label={t("bio")}
              icon={FileText}
              value={e.formData.bio}
              onChange={(v) => e.updateField("bio", v)}
              placeholder={t("bioPlaceholder")}
              error={e.errors.bio}
              hint={t("bioHint")}
              maxLength={PROFILE_BIO_MAX_LENGTH}
              // #649: as with `full_name`, the schema does not trim `bio`, so the counter must not.
              countUnit="raw"
            />
          </div>

          {/* ── Divider ──────────────────────────── */}
          <div className="my-6 border-t border-border" />

          {/* ── Security Note ────────────────────── */}
          <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-border bg-surface-2/50 px-4 py-3">
            <Shield className="mt-0.5 h-4 w-4 flex-shrink-0 text-text-primary" />
            <p className="text-xs leading-relaxed text-text-primary">
              {t("securityNote")}
            </p>
          </div>

          {/* ── Action Buttons ───────────────────── */}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            {/* Left: Cancel + Reset */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={e.handleCancel}
                className="inline-flex items-center gap-2 rounded-2xl border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-text-secondary transition-all duration-200 hover:bg-surface-2"
              >
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                {t("cancel")}
              </button>

              {e.hasChanges && (
                <button
                  type="button"
                  onClick={e.handleReset}
                  className="inline-flex items-center gap-2 rounded-2xl border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-text-secondary transition-all duration-200 hover:bg-surface-2 hover:text-text-primary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("reset")}
                </button>
              )}
            </div>

            {/* Right: Save */}
            <button
              type="submit"
              disabled={e.saving || !e.hasChanges || usernameMalformed}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-text-primary to-text-secondary py-2.5 text-sm font-semibold text-white shadow-lg shadow-text-primary/10 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-text-primary/15 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
            >
              {e.saving ? (
                <>
                  <Spinner className="h-4 w-4" />
                  {t("saving")}
                </>
              ) : e.saveSuccess ? (
                <>
                  <Check className="h-4 w-4" />
                  {t("saved")}
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  {t("saveChanges")}
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* ── Avatar Preview Card ──────────────────── */}
      {(e.avatarPreviewUrl || e.formData.avatar_url.trim().length > 0) &&
        !e.avatarRemoved && (
          <div className="mt-6 rounded-3xl border border-border bg-surface p-6 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-2">
                <Image className="h-3.5 w-3.5 text-text-primary" />
              </div>
              <h3 className="text-sm font-bold text-text-primary">
                {t("avatarPreview")}
              </h3>
            </div>

            <div className="flex items-center gap-4 rounded-2xl bg-surface-2/50 p-4">
              {/* Multiple Sizes */}
              <div className="flex items-end gap-3">
                <div className="text-center">
                  <Avatar
                    src={resolvedAvatarSrc || undefined}
                    name={displayName}
                    size="2xl"
                    className="ring-2 ring-white shadow-md"
                  />
                  <p className="mt-1 text-[10px] text-text-tertiary">{t("large")}</p>
                </div>
                <div className="text-center">
                  <Avatar
                    src={resolvedAvatarSrc || undefined}
                    name={displayName}
                    size="md"
                    className="ring-2 ring-white shadow-sm"
                  />
                  <p className="mt-1 text-[10px] text-text-tertiary">{t("med")}</p>
                </div>
                <div className="text-center">
                  <Avatar
                    src={resolvedAvatarSrc || undefined}
                    name={displayName}
                    size="sm"
                    className="ring-1 ring-white shadow-sm"
                  />
                  <p className="mt-1 text-[10px] text-text-tertiary">{t("sm")}</p>
                </div>
              </div>

              {/* Profile Preview */}
              <div className="ml-auto rounded-2xl border border-border bg-surface p-3">
                <div className="flex items-center gap-2.5">
                  <Avatar
                    src={resolvedAvatarSrc || undefined}
                    name={displayName}
                    size="md"
                  />
                  <div>
                    <p className="text-sm font-bold text-text-primary">
                      {e.formData.display_name || t("defaultDisplayName")}
                    </p>
                    <p className="text-xs text-text-tertiary">
                      <bdi dir="ltr">@{e.formData.username || t("defaultUsername")}</bdi>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
