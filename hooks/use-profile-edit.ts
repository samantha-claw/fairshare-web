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

  /* ── Delete Old Avatar from Storage ──────────────── */

  async function deleteOldAvatar(avatarUrl: string, uid: string) {
    try {
      // Skip external avatars (e.g. Google OAuth profile pictures)
      if (!avatarUrl.includes("supabase.co")) return;

      // Extract the file path from the URL
      // The URL format is typically: .../storage/v1/object/public/avatars/{uid}/filename
      const url = new URL(avatarUrl);
      const pathParts = url.pathname.split("/avatars/");
      if (pathParts.length > 1) {
        // Decode any URI-encoded characters (e.g. %20 → space)
        const filePath = decodeURIComponent(pathParts[1]);
        const { error: removeError } = await supabase.storage
          .from("avatars")
          .remove([filePath]);

        if (removeError) {
          console.error("Failed to remove old avatar:", removeError);
        }
      }
    } catch (err) {
      // Silently fail — old avatar cleanup is best-effort
      console.warn("Could not delete old avatar file:", err);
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

      if (avatarFile) {
        // Upload new avatar
        finalAvatarUrl = await uploadAvatar(avatarFile, userId);

        // Delete old avatar if it existed
        if (originalData.avatar_url.trim()) {
          await deleteOldAvatar(originalData.avatar_url, userId);
        }
      } else if (avatarRemoved && originalData.avatar_url.trim()) {
        // User removed their avatar — delete old file
        await deleteOldAvatar(originalData.avatar_url, userId);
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

      setSaveSuccess(true);

      // Auto-clear success after delay
      setTimeout(() => setSaveSuccess(false), 4000);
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