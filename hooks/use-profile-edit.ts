"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useEffect, useState, useCallback, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { validate as zodValidate } from "@/lib/validate";
import { profileEditSchema } from "@/lib/validations";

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

export function useProfileEdit() {
  const router = useRouter();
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
  router.replace("/login");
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
      setErrors({ general: "Failed to load your profile data." });
    } finally {
      setLoading(false);
    }
  }, [supabase, router]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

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

  function handleAvatarSelect(file: File | null) {
    // Revoke previous preview URL
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
      setAvatarPreviewUrl(null);
    }

    if (file) {
      // Validate file type
      if (!file.type.startsWith("image/")) {
        setErrors((prev) => ({
          ...prev,
          avatar_url: "Please select a valid image file.",
        }));
        return;
      }

      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        setErrors((prev) => ({
          ...prev,
          avatar_url: "Image must be under 5MB.",
        }));
        return;
      }

      setAvatarFile(file);
      setAvatarRemoved(false);
      const previewUrl = URL.createObjectURL(file);
      setAvatarPreviewUrl(previewUrl);

      // Clear any avatar errors
      if (errors.avatar_url) {
        setErrors((prev) => {
          const next = { ...prev };
          delete next.avatar_url;
          return next;
        });
      }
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

  async function uploadAvatar(file: File, uid: string): Promise<string> {
    // Use a constant path per user so upsert actually overwrites the same file
    const filePath = `${uid}/profile_image`;

    // Upload file to the 'avatars' bucket
    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, file, {
        cacheControl: "3600",
        upsert: true,
      });

    if (uploadError) throw uploadError;

    // Get the public URL
    const {
      data: { publicUrl },
    } = supabase.storage.from("avatars").getPublicUrl(filePath);

    // Append cache-busting param so browsers/CDNs fetch the new image
    return `${publicUrl}?t=${Date.now()}`;
  }

  /* ── Stored Avatar Object ────────────────────────── */

  /**
   * The stored path behind a Supabase avatar URL, or null when the picture is not ours (a Google or
   * Gravatar URL) or the URL carries no path.
   */
  function avatarObjectPath(avatarUrl: string): string | null {
    if (!avatarUrl.includes("supabase.co")) return null;

    try {
      const url = new URL(avatarUrl);
      const pathParts = url.pathname.split("/avatars/");
      if (pathParts.length < 2 || !pathParts[1]) return null;
      // Decode any URI-encoded characters (e.g. %20 -> space)
      return decodeURIComponent(pathParts[1]);
    } catch {
      return null;
    }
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

  /* ── Save ────────────────────────────────────────── */

  async function handleSave(e: FormEvent) {
    e.preventDefault();

    if (!validate()) return;
    if (!userId) return;

    setSaving(true);
    setErrors({});
    setSaveSuccess(false);

    try {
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
      let avatarDeleteFailed = false;
      // A stored object to remove, but only once the profile has stopped pointing at it (#232).
      let objectToRemove: string | null = null;

      if (avatarFile) {
        // Upload new avatar
        finalAvatarUrl = await uploadAvatar(avatarFile, userId);

        // #230: the upload path is a constant per user (`${uid}/profile_image`, upsert: true), so a
        // replacement overwrites the previous object in place. There is no separate old file to
        // remove, and deleting here would remove the picture that was just uploaded. If the stored
        // path ever becomes per-upload, remove the *previous* path here, never the new one.
      } else if (avatarRemoved && originalData.avatar_url.trim()) {
        // Removal is the mirror case: the object is what the profile currently points at, so it is
        // removed after the update lands, never before. A failed update then destroys nothing and
        // cannot leave a broken picture behind.
        objectToRemove = avatarObjectPath(originalData.avatar_url);
        finalAvatarUrl = "";
      }

      // Update profile
      const { error: updateError } = await supabase
        .from("profiles")
        .update({
          display_name: normalized.display_name,
          username: trimmedUsername,
          full_name: normalized.full_name,
          avatar_url: finalAvatarUrl,
          bio: normalized.bio,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);

      if (updateError) throw updateError;

      // The profile no longer points at the object, so removing it is safe now. A refusal (no
      // storage policy yet) or a throw is reported below, not swallowed.
      if (objectToRemove && !(await removeAvatarObject(objectToRemove))) {
        avatarDeleteFailed = true;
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
    } catch (err: any) {
      console.error("Save error:", err);
      // #100: the uniqueness check above cannot see a row the SELECT policy hides, so a name that is
      // taken can only be discovered by the unique index at update time. That comes back as 23505,
      // and showing its text puts "duplicate key value violates unique constraint" on screen.
      const message = String(err?.message ?? "");
      const usernameTaken =
        err?.code === "23505" ||
        /duplicate key/i.test(message) ||
        /profiles_username/i.test(message);

      if (usernameTaken) {
        setErrors({ username: USERNAME_TAKEN });
      } else {
        setErrors({
          general: message || "Failed to save changes. Please try again.",
        });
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
    saving,
    errors,
    formData,
    hasChanges,
    saveSuccess,

    // Avatar
    avatarFile,
    avatarPreviewUrl,
    avatarRemoved,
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