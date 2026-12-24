"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useEffect, useState, useCallback, useRef, type FormEvent } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";
import { validate as zodValidate } from "@/lib/validate";
import { profileEditSchema } from "@/lib/validations";
import { avatarObjectPath, isOwnAvatarObject, newAvatarObjectPath } from "@/lib/avatar-path";
import { isAvatarTranscodeType, prepareAvatarForUpload, validateAvatarFile } from "@/lib/avatar-file";

// ==========================================
// 🧩 TYPES
// ==========================================

interface ProfileFormData {
  display_name: string;
  username: string;
  full_name: string;
  avatar_url: string;
  bio: string;
}

interface FormErrors {
  display_name?: string;
  username?: string;
  full_name?: string;
  avatar_url?: string;
  bio?: string;
  general?: string;
}

// ==========================================
// ⚙️ LOGIC & STATE
// ==========================================

/** The field error the page translates. Nothing user-facing is written in this hook. */
export const USERNAME_TAKEN = "username-taken";

/**
 * #230: the picture left the profile but the stored object could not be deleted. The page translates
 * this code, so the residue is on screen instead of in a console line nobody reads.
 */
export const AVATAR_DELETE_FAILED = "avatar-delete-failed";

/**
 * #345: the chosen photo is a HEIC/HEIF this browser cannot decode, so it cannot be converted to a
 * format other people can see. Its own code because it is its own situation: the file is a valid
 * image and it came from our own accepted list, so the "not a valid image file" sentence would be
 * false, and the user needs to be told what to do instead (save it as JPEG or PNG, or pick another).
 */
export const AVATAR_CANNOT_CONVERT = "avatar-cannot-convert";

/**
 * #415: the chosen file is not an image this app accepts. A code like the three around it, so the
 * page translates it; the sentence used to be written here, in English, and an Arabic profile page
 * printed it as it stood.
 */
export const AVATAR_INVALID_TYPE = "avatar-invalid-type";

/**
 * #415: the chosen image is over the bucket's limit, either as chosen or after conversion. Same
 * reason as above - the sentence lives in the catalogue, not in this hook.
 */
export const AVATAR_TOO_LARGE = "avatar-too-large";

/**
 * #238: the update reported no error and changed no row, so the profile still points at the picture.
 * Asking for the row back is the only way to tell the two apart, and the page translates this code.
 */
export const PROFILE_UPDATE_FAILED = "profile-update-failed";
// #400: a save that failed for a reason we have no sentence for - a dropped connection, a rejected
// request. The user gets this code, which the page translates; the exception itself goes to the
// console, the same way the route boundary handles it. Before this, the page printed the browser's
// own words ("TypeError: Failed to fetch") in the error banner.
export const PROFILE_SAVE_FAILED = "profile-save-failed";
// #400 review: `general` is not only a save slot. A profile that fails to load used to put an English
// literal here, which the page then showed untranslated - and with the banner mapping anything
// unrecognised to the save sentence, it would have claimed a save had been lost. Its own code keeps
// both true: the sentence matches the failure, and it is translated.
export const PROFILE_LOAD_FAILED = "profile-load-failed";

/**
 * #400: which code a failed save turns into, decided once so the page never has to see the exception.
 *
 * A `23505` on `profiles_username` means the name is taken - the uniqueness check cannot see a row the
 * SELECT policy hides, so the unique index is the first thing that notices. `PROFILE_UPDATE_FAILED` is
 * our own throw for a write that changed no row. Everything else is a transport or server failure with
 * no sentence of ours: it becomes `PROFILE_SAVE_FAILED`, and its own message goes to the console
 * rather than the form.
 */
export function profileSaveErrorCode(err: unknown): string {
  const fields = (err ?? {}) as { message?: unknown; code?: unknown };
  const message = String(fields.message ?? "");
  if (message === PROFILE_UPDATE_FAILED) return PROFILE_UPDATE_FAILED;
  if (
    fields.code === "23505" ||
    /duplicate key/i.test(message) ||
    /profiles_username/i.test(message)
  ) {
    return USERNAME_TAKEN;
  }
  return PROFILE_SAVE_FAILED;
}

/**
 * #238: where a stored object storage refused to delete waits for its next attempt. Scoped per user,
 * like the signup notice, so one account's leftover can never be deleted on another's behalf. The
 * profile row is the alternative home for this, and a new column is the API lane's to add.
 */
const PENDING_AVATAR_REMOVAL_KEY = "fairshare:pending-avatar-removal";
const pendingAvatarRemovalKey = (userId: string) =>
  `${PENDING_AVATAR_REMOVAL_KEY}:${userId}`;

function rememberPendingAvatarRemoval(userId: string, path: string): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(pendingAvatarRemovalKey(userId), path);
  } catch {
    // Storage may be unavailable. The state in this hook still carries the retry for this visit.
  }
}

function readPendingAvatarRemoval(userId: string): string | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(pendingAvatarRemovalKey(userId));
    if (!value) return null;
    // A path outside this user's own prefix is not ours to delete, whatever put it there. Drop it
    // rather than leaving it to be re-read on every visit: it is inert, but inert junk that looks
    // like a pending delete is the kind of thing a later change mistakes for a real one.
    if (!isOwnAvatarObject(value, userId)) {
      window.localStorage.removeItem(pendingAvatarRemovalKey(userId));
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function forgetPendingAvatarRemoval(userId: string): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(pendingAvatarRemovalKey(userId));
  } catch {
    // Nothing to do: the retry that got us here already succeeded.
  }
}

export function useProfileEdit() {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  /* ── State ───────────────────────────────────────── */
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saveSuccess, setSaveSuccess] = useState(false);

  const [originalData, setOriginalData] = useState<ProfileFormData>({
    display_name: "",
    username: "",
    full_name: "",
    avatar_url: "",
    bio: "",
  });

  const [formData, setFormData] = useState<ProfileFormData>({
    display_name: "",
    username: "",
    full_name: "",
    avatar_url: "",
    bio: "",
  });

  /* ── Avatar File State ───────────────────────────── */
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /* ── Pending Avatar Removal (#238) ───────────────── */
  const [pendingAvatarRemoval, setPendingAvatarRemoval] = useState<string | null>(
    null
  );
  // One retry is honest; a loop is not. Once a retry has failed, later saves and mounts leave the
  // message up and stop firing requests the storage policy is going to refuse anyway.
  const avatarRemovalRetriedRef = useRef(false);
  const avatarRetryOnMountRef = useRef(false);

  /* ── Derived ─────────────────────────────────────── */

  const hasChanges =
    formData.display_name !== originalData.display_name ||
    formData.username !== originalData.username ||
    formData.full_name !== originalData.full_name ||
    formData.avatar_url !== originalData.avatar_url ||
    formData.bio !== originalData.bio ||
    avatarFile !== null ||
    avatarRemoved;

  /* ── Fetch Current Profile ───────────────────────── */

  const fetchProfile = useCallback(async () => {
    try {
     const {
  data: { user },
  error: authError,
} = await supabase.auth.getUser();
if (!user || authError) {
  router.replace(loginHref(currentPathWithSearch(pathname, typeof window === "undefined" ? "" : window.location.search)));
  return;
}
setUserId(user.id);
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name, username, full_name, avatar_url, bio")
        .eq("id", user.id)
        .single();

      if (error) throw error;

      if (data) {
        const profileData: ProfileFormData = {
          display_name: data.display_name || "",
          username: data.username || "",
          full_name: data.full_name || "",
          avatar_url: data.avatar_url || "",
          bio: data.bio || "",
        };
        setFormData(profileData);
        setOriginalData(profileData);
      }
    } catch (err) {
      console.error("Failed to load profile:", err);
      setErrors({ general: PROFILE_LOAD_FAILED });
    } finally {
      setLoading(false);
    }
  }, [supabase, router, pathname]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  /* ── Retry a Refused Removal on Mount (#238) ─────── */

  // #238: pick up an object an earlier visit could not delete. The stored key is scoped to the user,
  // so this waits until the user is known, and it runs once per mount rather than on every render.
  useEffect(() => {
    if (avatarRetryOnMountRef.current || !userId) return;
    // #428: the once-per-mount guard is set here, before the early return, not after it. A run that
    // found nothing in storage used to leave the guard unset, so a later run could still fire - and
    // if by then a save had stored a path, it fired an extra removal and re-armed the save retry.
    avatarRetryOnMountRef.current = true;

    const stored = readPendingAvatarRemoval(userId);
    if (!stored) return;

    avatarRemovalRetriedRef.current = false;
    setPendingAvatarRemoval(stored);
    void retryAvatarRemoval(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  /* ── Cleanup object URL on unmount or change ─────── */

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
      }
    };
  }, [avatarPreviewUrl]);

  /* ── Field Update ────────────────────────────────── */

  function updateField(field: keyof ProfileFormData, value: string) {
    setFormData((prev) => ({ ...prev, [field]: value }));

    // Clear field error on change
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }

    // Clear success on any change
    if (saveSuccess) setSaveSuccess(false);
  }

  /* ── Avatar File Selection ───────────────────────── */

  /** Commit a chosen (or converted) file: state, preview, and clearing the previous message. */
  function applyAvatarFile(chosen: File) {
    setAvatarFile(chosen);
    setAvatarRemoved(false);
    setAvatarPreviewUrl(URL.createObjectURL(chosen));

    // Clear any avatar errors
    if (errors.avatar_url) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.avatar_url;
        return next;
      });
    }
    if (saveSuccess) setSaveSuccess(false);
  }

  /** The messages the picker can show about a chosen file, in one place. */
  function setAvatarFileProblem(problem: "type" | "size" | "cannot-convert") {
    setErrors((prev) => ({
      ...prev,
      avatar_url:
        problem === "size"
          ? AVATAR_TOO_LARGE
          : problem === "cannot-convert"
            ? AVATAR_CANNOT_CONVERT
            : AVATAR_INVALID_TYPE,
    }));
  }

  function handleAvatarSelect(file: File | null) {
    // Revoke previous preview URL
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
      setAvatarPreviewUrl(null);
    }

    if (file) {
      // #33: the same list the bucket enforces, not `image/*`. A file the bucket will refuse is
      // refused here with a message about the file, instead of after an upload with a message about
      // the save.
      const problem = validateAvatarFile(file);
      if (problem) {
        setAvatarFileProblem(problem);
        return;
      }

      // #345: a HEIC or HEIF is converted before it is stored, so the picture other people fetch is a
      // format their browser can render. Only those two formats take this path; everything the app
      // already accepted is stored exactly as it was chosen, synchronously, as before.
      if (isAvatarTranscodeType(file.type)) {
        void prepareAvatarForUpload(file).then((prepared) => {
          if (!prepared.ok) {
            // A file this browser cannot decode is refused, not uploaded and left invisible to
            // everyone but the person who chose it - and it gets its own code, because it is a valid
            // image that our own picker offered. The page turns the code into a sentence that says
            // what to do about it.
            setAvatarFileProblem(prepared.problem === "size" ? "size" : "cannot-convert");
            return;
          }
          applyAvatarFile(prepared.file);
        });
        return;
      }

      applyAvatarFile(file);
    } else {
      setAvatarFile(null);
    }

    // Clear success on any change
    if (saveSuccess) setSaveSuccess(false);
  }

  /* ── Avatar Remove ───────────────────────────────── */

  function handleAvatarRemove() {
    // Revoke previous preview URL
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
      setAvatarPreviewUrl(null);
    }

    setAvatarFile(null);
    setAvatarRemoved(true);
    setFormData((prev) => ({ ...prev, avatar_url: "" }));

    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    // Clear any avatar errors
    if (errors.avatar_url) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.avatar_url;
        return next;
      });
    }

    // Clear success on any change
    if (saveSuccess) setSaveSuccess(false);
  }

  /* ── Trigger File Input ──────────────────────────── */

  function triggerFileInput() {
    fileInputRef.current?.click();
  }

  /* ── Validation ──────────────────────────────────── */

  function buildNormalizedPayload() {
    return {
      display_name: formData.display_name.trim(),
      username: formData.username.trim().toLowerCase(),
      full_name: formData.full_name.trim(),
      bio: formData.bio.trim(),
      avatar_url: formData.avatar_url.trim(),
    };
  }

  function validate(): boolean {
    const result = zodValidate(profileEditSchema, buildNormalizedPayload());

    if (!result.success) {
      setErrors(result.errors as FormErrors);
      return false;
    }

    setErrors({});
    return true;
  }

  /* ── Upload Avatar to Supabase Storage ───────────── */

  async function uploadAvatar(
    file: File,
    uid: string
  ): Promise<{ url: string; path: string }> {
    // #241: one key per upload, not one per user. The old path stays as it is until the profile has
    // moved off it, so a save that fails leaves the previous picture intact and one unreferenced
    // object to clean up, instead of a picture that silently changed for everyone else.
    //
    // `upsert: false` on purpose: a collision means something is wrong with the key, and overwriting
    // would hide it. The caller keeps `path` so it can remove the object if the save does not land.
    const filePath = newAvatarObjectPath(uid);

    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, file, {
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadError) throw uploadError;

    // Get the public URL
    const {
      data: { publicUrl },
    } = supabase.storage.from("avatars").getPublicUrl(filePath);

    // No `?t=` cache-buster: a new key is already a new URL, and a stored URL with a timestamp in it
    // is one more thing to parse on the way back out. URLs written before this change still carry
    // one, and avatarObjectPath ignores the query.
    return { url: publicUrl, path: filePath };
  }

  /* ── Stored Avatar Object ────────────────────────── */

  /**
   * Remove an object, but only one of this user's. A path outside their own prefix is not a failure:
   * there is nothing of theirs to delete, and the profile is being moved off it either way. Saying
   * "the picture could not be deleted" about someone else's object would be a lie with a scary face.
   */
  async function removeOwnAvatarObject(path: string | null): Promise<boolean> {
    if (!isOwnAvatarObject(path, userId)) {
      if (path) {
        console.error("Refusing to delete an avatar object outside this user's prefix:", path);
      }
      return true;
    }
    return removeAvatarObject(path);
  }

  /**
   * Removes the stored object at `filePath`. Returns false when storage refused or the call threw, so
   * the caller can put the failure on screen. It never throws and never hides the reason.
   */
  async function removeAvatarObject(filePath: string): Promise<boolean> {
    try {
      const { error: removeError } = await supabase.storage
        .from("avatars")
        .remove([filePath]);

      if (removeError) {
        console.error("Failed to remove avatar object:", removeError);
        return false;
      }

      return true;
    } catch (err) {
      console.error("Could not delete avatar object:", err);
      return false;
    }
  }

  /**
   * #238: try again the delete storage refused on an earlier save. Returns true when the object is
   * gone. A second failure is reported once and not retried again in this visit.
   */
  async function retryAvatarRemoval(filePath: string): Promise<boolean> {
    if (avatarRemovalRetriedRef.current) return false;
    avatarRemovalRetriedRef.current = true;

    if (await removeOwnAvatarObject(filePath)) {
      setPendingAvatarRemoval(null);
      if (userId) forgetPendingAvatarRemoval(userId);
      setErrors((prev) => {
        const next = { ...prev };
        if (next.avatar_url === AVATAR_DELETE_FAILED) delete next.avatar_url;
        return next;
      });
      return true;
    }

    // The retry failed too. The path stays where it is, so a later visit can try once more, and the
    // message stays on screen rather than being replaced by a success.
    setErrors((prev) => ({ ...prev, avatar_url: AVATAR_DELETE_FAILED }));
    return false;
  }

  /* ── Save ────────────────────────────────────────── */

  async function handleSave(e: FormEvent) {
    e.preventDefault();

    if (!validate()) return;
    if (!userId) return;

    setSaving(true);
    setErrors({});
    setSaveSuccess(false);

    // Declared outside the try because the catch has to clean up after a failed save (#241).
    let uploadedObjectPath: string | null = null;
    // Set once the profile row has actually moved. The catch removes `uploadedObjectPath` only while
    // this is false: after the update lands, that object is what the profile points at, and deleting
    // it would be the broken picture #232 exists to prevent. Nothing between the update and the end
    // of the try throws today; the flag is here so it cannot start doing that unnoticed.
    let profileUpdated = false;

    try {
      // #238: a leftover delete from an earlier save gets its attempt before anything else touches
      // the avatar. It used to be skipped when this save uploaded, because the upload overwrote the
      // same constant path and the object the earlier delete owed was already gone. #241's per-upload
      // key ends that: an upload cannot overwrite an object an earlier delete still owes, so the
      // retry runs either way, and skipping it now would strand the object forever.
      let avatarDeleteFailed = pendingAvatarRemoval
        ? !(await retryAvatarRemoval(pendingAvatarRemoval))
        : false;

      // Check username uniqueness if changed
      const normalized = buildNormalizedPayload();
      const trimmedUsername = normalized.username;

      if (trimmedUsername !== originalData.username.toLowerCase()) {
        const { data: existingUser } = await supabase
          .from("profiles")
          .select("id")
          .eq("username", trimmedUsername)
          .neq("id", userId)
          .maybeSingle();

        if (existingUser) {
          // A code, not a sentence: the page translates it, so the Arabic form says it in Arabic
          // (#195 review). The catalog string is auth.register.usernameTaken.
          setErrors({ username: USERNAME_TAKEN });
          setSaving(false);
          return;
        }
      }

      // Handle avatar upload / removal
      let finalAvatarUrl = normalized.avatar_url;
      // A stored object to remove, but only once the profile has stopped pointing at it (#232).
      let objectToRemove: string | null = null;
      // The object the profile pointed at before this save, when this save replaces it (#241). It is
      // reclaimed only after the update lands, so a failed save leaves the old picture's bytes alone.
      // (`uploadedObjectPath`, the object this save created, is declared above the try so the catch
      // can remove it when the update does not land.)
      let previousObjectPath: string | null = null;

      if (avatarFile) {
        // Upload new avatar, to a key of its own (#241).
        const uploaded = await uploadAvatar(avatarFile, userId);
        finalAvatarUrl = uploaded.url;
        uploadedObjectPath = uploaded.path;

        // #230 + #241: the previous object is now the one the profile is about to stop pointing at,
        // so it is removed after the update lands - the previous path, never the new one. Before
        // #241 the path was constant and the upload had already overwritten it, which is why this
        // was "nothing to remove".
        previousObjectPath = avatarObjectPath(originalData.avatar_url);
      } else if (avatarRemoved && originalData.avatar_url.trim()) {
        // Removal is the mirror case: the object is what the profile currently points at, so it is
        // removed after the update lands, never before. A failed update then destroys nothing and
        // cannot leave a broken picture behind.
        objectToRemove = avatarObjectPath(originalData.avatar_url);
        finalAvatarUrl = "";
      }

      // Update profile
      const { data: updatedRow, error: updateError } = await supabase
        .from("profiles")
        .update({
          display_name: normalized.display_name,
          username: trimmedUsername,
          full_name: normalized.full_name,
          avatar_url: finalAvatarUrl,
          bio: normalized.bio,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId)
        // #238: no error is not proof the write landed. Zero rows means the profile still points at
        // the picture, and deleting the object after that leaves a broken image with no way back.
        .select("id")
        .maybeSingle();

      if (updateError) throw updateError;
      if (!updatedRow) throw new Error(PROFILE_UPDATE_FAILED);
      profileUpdated = true;

      // A replacement leaves the previous object unreferenced; a removal leaves the object the
      // profile just let go of. Either way, only now is it safe to delete (#232).
      if (uploadedObjectPath && previousObjectPath) {
        objectToRemove = previousObjectPath;
      }

      // The profile no longer points at the object, so removing it is safe now. A refusal (no
      // storage policy yet) or a throw is reported below, not swallowed.
      if (objectToRemove && !(await removeOwnAvatarObject(objectToRemove))) {
        avatarDeleteFailed = true;
        // #238: the path was a local, so a refusal used to erase the only record of an object that
        // still needs removing. Keep it in state and in storage, so the next save or visit retries.
        setPendingAvatarRemoval(objectToRemove);
        avatarRemovalRetriedRef.current = false;
        rememberPendingAvatarRemoval(userId, objectToRemove);
      }

      // Update original data reference
      const updatedData: ProfileFormData = {
        display_name: normalized.display_name,
        username: trimmedUsername,
        full_name: normalized.full_name,
        avatar_url: finalAvatarUrl,
        bio: normalized.bio,
      };
      setOriginalData(updatedData);
      setFormData(updatedData);

      // Clear avatar file state
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
        setAvatarPreviewUrl(null);
      }
      setAvatarFile(null);
      setAvatarRemoved(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      if (avatarDeleteFailed) {
        // The profile is clear, the stored object is not. Say so rather than logging it (#230).
        setErrors({ avatar_url: AVATAR_DELETE_FAILED });
      } else {
        setSaveSuccess(true);

        // Auto-clear success after delay
        setTimeout(() => setSaveSuccess(false), 4000);
      }
    } catch (err) {
      console.error("Save error:", err);

      // #241: the upload landed but the profile did not, so this object is referenced by nothing.
      // Removing it is what keeps a failed save from leaving bytes behind, and it is safe here in a
      // way it is not after a successful update: the profile has not moved, so the picture on screen
      // is still the old one.
      if (uploadedObjectPath && !profileUpdated) {
        if (!(await removeOwnAvatarObject(uploadedObjectPath)) && !pendingAvatarRemoval) {
          // Storage refused. Keep the path so a later save or visit retries it (#238), but only when
          // the slot is free: an object the profile might still point at outranks one it does not.
          setPendingAvatarRemoval(uploadedObjectPath);
          avatarRemovalRetriedRef.current = false;
          rememberPendingAvatarRemoval(userId, uploadedObjectPath);
        }
      }

      // #100: the uniqueness check above cannot see a row the SELECT policy hides, so a name that is
      // taken can only be discovered by the unique index at update time. That comes back as 23505,
      // and showing its text puts "duplicate key value violates unique constraint" on screen.
      // #151: `catch (err)` types the binding as `unknown`, so the two fields this reads are narrowed
      // once, here, instead of the catch binding being typed `any` to reach them.
      const code = profileSaveErrorCode(err);

      if (code === PROFILE_UPDATE_FAILED) {
        // The write changed no row, so nothing was deleted and nothing was saved. The page says so in
        // the reader's language rather than showing a code.
        setErrors({ general: PROFILE_UPDATE_FAILED });
      } else if (code === USERNAME_TAKEN) {
        setErrors({ username: USERNAME_TAKEN });
      } else {
        // #400: never surface the exception text. `message` here is whatever the browser or the
        // transport said, and it is not written for the person reading the form.
        console.error("[profile-edit] save failed:", err);
        setErrors({ general: PROFILE_SAVE_FAILED });
      }
    } finally {
      setSaving(false);
    }
  }

  /* ── Reset ───────────────────────────────────────── */

  function handleReset() {
    setFormData({ ...originalData });
    setErrors({});
    setSaveSuccess(false);

    // Reset avatar file state
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
      setAvatarPreviewUrl(null);
    }
    setAvatarFile(null);
    setAvatarRemoved(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  /* ── Navigation ──────────────────────────────────── */

  function handleCancel() {
    router.push("/dashboard/profile");
  }

  /* ── Return ──────────────────────────────────────── */

  return {
    // State
    loading,
    // #366 — the username the form loaded, so the availability check can tell "taken" from "mine".
    originalUsername: originalData.username,
    saving,
    errors,
    formData,
    hasChanges,
    saveSuccess,

    // Avatar
    avatarFile,
    avatarPreviewUrl,
    avatarRemoved,
    pendingAvatarRemoval,
    fileInputRef,

    // Actions
    updateField,
    handleSave,
    handleReset,
    handleCancel,
    handleAvatarSelect,
    handleAvatarRemove,
    triggerFileInput,
  };
}