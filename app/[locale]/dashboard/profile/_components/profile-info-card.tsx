"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AtSign, Check, Pencil, Share2, UserCheck, UserPlus, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import { validate as zodValidate } from "@/lib/validate";
import {
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  pasteGuard,
  profileEditSchema,
} from "@/lib/validations";
import {
  PROFILE_UPDATE_FAILED,
  USERNAME_TAKEN,
  profileSaveErrorCode,
} from "@/hooks/use-profile-edit";
import type { FriendStatus, UserProfile } from "@/types/profile";
import { ProfileLinks } from "./profile-links";

// ==========================================
// 🧩 TYPES
// ==========================================
type FriendshipDirection = "incoming" | "outgoing" | null;
type EditableField = "full_name" | "username";

interface ProfileInfoCardProps {
  profile: UserProfile;
  isOwnProfile?: boolean;
  friendStatus?: FriendStatus;
  friendshipDirection?: FriendshipDirection;
  isProcessing?: boolean;
  onAddFriend?: () => void;
  onCancelRequest?: () => void;
  onAcceptRequest?: () => void;
  onShareProfile?: () => void;
  /** Re-read the profile after a row saved, so the page shows what the database holds. */
  onSaved?: () => void;
}

// ==========================================
// 🎨 AVATAR FALLBACK HELPER
// ==========================================
function getInitials(name: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/** The ghost affordance that opens a row for editing, and the two that close it again. */
const ICON_BUTTON =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-tertiary transition-colors duration-200 hover:bg-surface-2 hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50";

// ==========================================
// 🎨 UI RENDER
// ==========================================
/**
 * The profile as one card: who this is, then the account's own fields as rows.
 *
 * #661: this page used to be a showcase - a gradient cover with blur blobs, glass action pills, four
 * coloured stat tiles, a per-group balance list and an embedded activity feed. #661 made it the app's
 * card; #661's follow-up (the `settings-3` pattern) made it a record of an account: one card, the
 * avatar and the name at the top of it, then label-over-value rows with a hairline between them, and
 * the two fields the owner can change here carrying a quiet pencil.
 *
 * What a reader is meant to see first is the person: avatar, name, handle. Everything below is their
 * account, and nothing on the card is decoration.
 *
 * Three rules hold in every row:
 *   - logical properties only, so the row reads the same way in both locales (`justify-between`,
 *     `gap`, `px`; no `ml`/`pr`/`left`);
 *   - every user-entered value is isolated in a `<bdi>` (#660), which is structural: the row's value
 *     is a `ReactNode` that each row builds inside the element that isolates it;
 *   - a row is read-first. Only full name and username open for editing, and only for the owner.
 */
export function ProfileInfoCard({
  profile,
  isOwnProfile = false,
  friendStatus = "none",
  friendshipDirection = null,
  isProcessing = false,
  onAddFriend,
  onCancelRequest,
  onAcceptRequest,
  onShareProfile,
  onSaved,
}: ProfileInfoCardProps) {
  const t = useTranslations("profile");
  const tEdit = useTranslations("profileEdit");
  const tHeader = useTranslations("profileHeader");
  const tAuth = useTranslations("auth.register");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const [editing, setEditing] = useState<EditableField | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedField, setSavedField] = useState<EditableField | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  useEffect(() => {
    if (!savedField) return;
    const timer = setTimeout(() => setSavedField(null), 3000);
    return () => clearTimeout(timer);
  }, [savedField]);

  const displayName =
    profile.display_name || profile.full_name || profile.username || tCommon("someone");
  // #181, narrow form: this screen used to print two digit conventions side by side. The join date is
  // formatted with the bare locale, the same way the rest of this screen formats dates.
  const joined = new Date(profile.created_at).toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  /* ── Row editing ─────────────────────────────────── */

  function startEdit(field: EditableField) {
    setEditing(field);
    setDraft(field === "username" ? profile.username : profile.full_name ?? "");
    setError(null);
    setSavedField(null);
  }

  function cancelEdit() {
    setEditing(null);
    setDraft("");
    setError(null);
  }

  async function save(field: EditableField) {
    const value = draft.trim();

    // The edit form's own schema, applied to the one field this row owns. Validating the whole object
    // would let a column this row is not touching refuse the save: `display_name` is NULL on an
    // account whose profile was never filled in, and the object schema requires two characters there.
    const result = zodValidate(profileEditSchema.shape[field], value);
    if (!result.success) {
      setError(field === "username" ? tAuth("usernameFormatHint") : tEdit("profileSaveFailed"));
      return;
    }

    setSaving(true);
    setError(null);

    // Built on save rather than on render: the card renders on every profile page, including the
    // signed-out preview paths, and a client that is only needed by a write should not exist until
    // there is one.
    const supabase = createClient();

    try {
      // #100: the SELECT policy cannot see a row it hides, so the unique index is the first thing to
      // notice a taken handle. Checking first keeps the common case from costing a failed write; the
      // `23505` in the catch is still what makes it correct.
      if (field === "username" && value.toLowerCase() !== profile.username.toLowerCase()) {
        const { data: existing } = await supabase
          .from("profiles")
          .select("id")
          .eq("username", value.toLowerCase())
          .neq("id", profile.id)
          .maybeSingle();

        if (existing) {
          setError(tAuth("usernameTaken"));
          return;
        }
      }

      const patch =
        field === "username" ? { username: value.toLowerCase() } : { full_name: value };

      const { data: updated, error: updateError } = await supabase
        .from("profiles")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", profile.id)
        // #238: no error is not proof the write landed. Zero rows means nothing changed, and the row
        // must not then show the new value.
        .select("id")
        .maybeSingle();

      if (updateError) throw updateError;
      if (!updated) throw new Error(PROFILE_UPDATE_FAILED);

      setEditing(null);
      setDraft("");
      setSavedField(field);
      onSaved?.();
    } catch (err) {
      const code = profileSaveErrorCode(err);
      setError(
        code === USERNAME_TAKEN
          ? tAuth("usernameTaken")
          : code === PROFILE_UPDATE_FAILED
            ? tEdit("profileUpdateFailed")
            : tEdit("profileSaveFailed")
      );
    } finally {
      setSaving(false);
    }
  }

  /* ── Rows ────────────────────────────────────────── */

  const rows: Array<{ key: EditableField | "joined" | "visibility"; label: string; value: ReactNode }> = [
    {
      key: "full_name",
      label: t("fullName"),
      value: (
        <bdi>{profile.full_name?.trim() ? profile.full_name : t("notProvided")}</bdi>
      ),
    },
    {
      key: "username",
      label: t("usernameLabel"),
      // #594: the handle is built inside the element that isolates it, rather than in a data array
      // with the `<bdi>` three lines away at render time. `tests/rtl-handle-bdi.test.ts` scans the
      // source for a template handle with no isolate in sight, and it is right not to follow
      // indirection: teaching it to look further would stop it catching the next one.
      value: <bdi dir="ltr">{`@${profile.username}`}</bdi>,
    },
    { key: "joined", label: t("joinedFairShare"), value: <bdi>{joined}</bdi> },
    {
      key: "visibility",
      label: t("visibilityLabel"),
      value: <bdi>{profile.is_public ? t("publicProfileLabel") : t("privateProfileLabel")}</bdi>,
    },
  ];

  const editable = (key: string): key is EditableField =>
    key === "full_name" || key === "username";

  return (
    <section className="w-full max-w-md rounded-3xl border border-border bg-surface shadow-sm">
      {/* Who this is. No cover, no ring, no badge: the avatar and the name are the header. */}
      <div className="flex items-start gap-4 p-6">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-lg font-semibold text-text-primary">
          {profile.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.avatar_url}
              alt={displayName}
              className="h-full w-full object-cover"
            />
          ) : (
            <span aria-hidden="true">{getInitials(displayName)}</span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h1 className="break-words text-base font-medium text-text-primary">
            <bdi>{displayName}</bdi>
          </h1>

          {/* #401: the row is `dir="ltr"`, not just the string. The @ here is an icon, not a
              character, so the flex row is what decides the order: in an RTL page the first child
              was laid out at the right edge and the header read `7play_519 @`. With the row set to
              ltr the icon stays left of the handle in both locales, and the handle is isolated from
              the page direction at the same time. */}
          <div
            className="mt-1 flex items-center gap-1 text-sm font-medium text-text-secondary"
            dir="ltr"
          >
            <AtSign className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {/* #660: user-entered, and the @ sits beside it - <bdi> isolates it; `dir` alone sets
                direction without isolating. */}
            <bdi dir="ltr" className="break-all">{profile.username}</bdi>
          </div>

          {profile.bio && profile.bio.trim().length > 0 && (
            <p className="mt-3 break-words text-sm leading-relaxed text-text-secondary">
              <bdi>{profile.bio}</bdi>
            </p>
          )}
        </div>
      </div>

      {/* Actions. The owner shares and reaches the edit form; a member gets the friend actions, which
          are the same behaviour on the app's primitives rather than a gradient button. */}
      <div className="flex flex-wrap items-center gap-2 px-6 pb-6">
        {isOwnProfile ? (
          <>
            {onShareProfile && (
              <Button variant="secondary" size="sm" onClick={onShareProfile}>
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                {tHeader("share")}
              </Button>
            )}
            {/* A navigation, so a link and not a button: middle-click and the keyboard both work, and
                the edit form still owns the avatar, the display name and the bio. */}
            <Link
              href="/dashboard/profile/edit"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary transition-colors duration-200 hover:bg-surface-2"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              {tHeader("edit")}
            </Link>
          </>
        ) : (
          <>
            {friendStatus === "none" && onAddFriend && (
              <Button size="sm" onClick={onAddFriend} disabled={isProcessing}>
                {isProcessing ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {tHeader("addFriend")}
              </Button>
            )}

            {friendStatus === "pending" && friendshipDirection === "outgoing" && (
              <Button variant="secondary" size="sm" onClick={onCancelRequest} disabled={isProcessing}>
                {isProcessing ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {tHeader("cancelRequest")}
              </Button>
            )}

            {friendStatus === "pending" && friendshipDirection === "incoming" && (
              <>
                <span className="text-xs font-medium text-text-secondary">
                  {tHeader("sentYouRequest")}
                </span>
                <Button variant="secondary" size="sm" onClick={onCancelRequest} disabled={isProcessing}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  {tHeader("decline")}
                </Button>
                <Button size="sm" onClick={onAcceptRequest} disabled={isProcessing}>
                  {isProcessing ? (
                    <Spinner className="h-3.5 w-3.5" />
                  ) : (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {tHeader("accept")}
                </Button>
              </>
            )}

            {/* The actions area states the state when there is nothing left to do: dropping it would
                leave the row empty for a friend. */}
            {friendStatus === "friends" && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary">
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {tHeader("friends")}
              </span>
            )}

            {friendStatus === "pending" && !friendshipDirection && onCancelRequest && (
              <Button variant="secondary" size="sm" onClick={onCancelRequest} disabled={isProcessing}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                {tHeader("cancel")}
              </Button>
            )}
          </>
        )}
      </div>

      {/* The account's own fields. Label above value, hairline between, action at the end edge. */}
      <dl className="border-t border-border">
        {rows.map((row, index) => (
          <div
            key={row.key}
            className={`px-6 py-3.5 ${index > 0 ? "border-t border-border" : ""}`}
          >
            {editing === row.key && editable(row.key) ? (
              <div>
                <label
                  htmlFor={`profile-${row.key}`}
                  className="block text-xs text-text-tertiary"
                >
                  {row.label}
                </label>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <input
                    ref={inputRef}
                    id={`profile-${row.key}`}
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      if (error) setError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void save(row.key as EditableField);
                      }
                      if (event.key === "Escape") {
                        event.preventDefault();
                        cancelEdit();
                      }
                    }}
                    // #635/#639: an HTML `maxlength` counts UTF-16 code units while the bound it
                    // stands for is counted in code points - by `char_length` in the database and by
                    // zod here. A name of 100 astral characters is 200 units, so a raw
                    // `PROFILE_FULL_NAME_MAX_LENGTH` cuts a legal name in half at 50. `pasteGuard` is
                    // the repo's one answer to that mismatch (#642, #655), and both name fields take
                    // it: the username bound is safe today only because `USERNAME_CHARSET` forbids
                    // astral characters, and a field that is safe by accident is the one the next
                    // field copies.
                    maxLength={pasteGuard(
                      row.key === "username"
                        ? PROFILE_USERNAME_MAX_LENGTH
                        : PROFILE_FULL_NAME_MAX_LENGTH
                    )}
                    dir={row.key === "username" ? "ltr" : undefined}
                    autoCapitalize={row.key === "username" ? "none" : undefined}
                    autoCorrect={row.key === "username" ? "off" : undefined}
                    spellCheck={row.key === "username" ? false : undefined}
                    disabled={saving}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-text-primary transition-colors duration-200 focus:border-text-secondary focus:outline-none focus:ring-2 focus:ring-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => void save(row.key as EditableField)}
                    disabled={saving}
                    aria-label={tCommon("save")}
                    className={ICON_BUTTON}
                  >
                    {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    onClick={cancelEdit}
                    disabled={saving}
                    aria-label={tCommon("cancel")}
                    className={ICON_BUTTON}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {error && (
                  <p role="alert" className="mt-1.5 text-xs text-negative">
                    {error}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <dt className="text-xs text-text-tertiary">{row.label}</dt>
                  <dd className="mt-0.5 break-words text-sm font-medium text-text-primary">
                    {row.value}
                  </dd>
                  {savedField === row.key && (
                    <p role="status" className="mt-1 text-xs text-positive">
                      {tEdit("saved")}
                    </p>
                  )}
                </div>
                {isOwnProfile && editable(row.key) && (
                  <button
                    type="button"
                    onClick={() => startEdit(row.key as EditableField)}
                    aria-label={t("editField", { field: row.label })}
                    className={ICON_BUTTON}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </dl>

      <ProfileLinks isOwnProfile={isOwnProfile} />
    </section>
  );
}
