"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useEffect, useState, useCallback, useRef, type FormEvent } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";
import { validate } from "@/lib/validate";
import { createGroupSchema } from "@/lib/validations";
import {
  GROUP_CREATE_FAILED,
  GROUP_MEMBER_ACCOUNT_DELETED,
  GROUP_OUTCOME_UNCONFIRMED,
} from "@/lib/groups/create-group-error";

// ==========================================
// 🧩 TYPES
// ==========================================

interface Currency {
  code: string;
  label: string;
  symbol: string;
  flag: string;
}

interface Friend {
  id: string;
  display_name: string;
  username: string;
  avatar_url: string;
}

interface FormErrors {
  name?: string;
  description?: string;
  currency?: string;
  friends?: string;
  general?: string;
}

// ==========================================
// 💱 CURRENCIES
// ==========================================

const CURRENCIES: Currency[] = [
  { code: "SDG", label: "Sudanese Pound", symbol: "ج.س", flag: "🇸🇩" },
  { code: "EGP", label: "Egyptian Pound", symbol: "ج.م", flag: "🇪🇬" },
  { code: "USD", label: "US Dollar", symbol: "$", flag: "🇺🇸" },
  { code: "EUR", label: "Euro", symbol: "€", flag: "🇪🇺" },
  { code: "GBP", label: "British Pound", symbol: "£", flag: "🇬🇧" },
  { code: "SAR", label: "Saudi Riyal", symbol: "ر.س", flag: "🇸🇦" },
  { code: "AED", label: "UAE Dirham", symbol: "د.إ", flag: "🇦🇪" },
  { code: "CAD", label: "Canadian Dollar", symbol: "C$", flag: "🇨🇦" },
  { code: "AUD", label: "Australian Dollar", symbol: "A$", flag: "🇦🇺" },
  { code: "JPY", label: "Japanese Yen", symbol: "¥", flag: "🇯🇵" },
  { code: "INR", label: "Indian Rupee", symbol: "₹", flag: "🇮🇳" },
  { code: "BRL", label: "Brazilian Real", symbol: "R$", flag: "🇧🇷" },
  { code: "MXN", label: "Mexican Peso", symbol: "Mex$", flag: "🇲🇽" },
  { code: "CHF", label: "Swiss Franc", symbol: "CHF", flag: "🇨🇭" },
  { code: "TRY", label: "Turkish Lira", symbol: "₺", flag: "🇹🇷" },
  { code: "KWD", label: "Kuwaiti Dinar", symbol: "د.ك", flag: "🇰🇼" },
  { code: "QAR", label: "Qatari Riyal", symbol: "ر.ق", flag: "🇶🇦" },
  { code: "OMR", label: "Omani Rial", symbol: "ر.ع", flag: "🇴🇲" },
  { code: "BHD", label: "Bahraini Dinar", symbol: "د.ب", flag: "🇧🇭" },
  { code: "JOD", label: "Jordanian Dinar", symbol: "د.ا", flag: "🇯🇴" },
];

// #40 — creation failures are reported as codes and the create page translates them. They live in
// lib/groups/create-group-error.ts so the mapping can be tested without rendering the page.
export { GROUP_CREATE_FAILED, GROUP_MEMBER_ACCOUNT_DELETED, GROUP_OUTCOME_UNCONFIRMED };

// `assert_account_not_deleted` is the one guard that raises a code of its own: SQLSTATE 23514 with the
// message sentinel below. 23514 is generic check_violation, so the message has to match too - a
// currency CHECK on `groups` raises the same SQLSTATE.
const DELETED_ACCOUNT_SQLSTATE = "23514";
const DELETED_ACCOUNT_SENTINEL = "CANNOT_ADD_DELETED_ACCOUNT";

/** A Postgres SQLSTATE: five upper-case alphanumerics. A DOMException's numeric code is not one. */
function isSqlState(value: unknown): value is string {
  return typeof value === "string" && /^[0-9A-Z]{5}$/.test(value);
}

/**
 * The message code for a failed creation.
 *
 * `create_group` is one plpgsql transaction, so a SQLSTATE is proof the group was not written. Nothing
 * else is: a thrown AbortError carries a numeric `code` of 20, and a PostgREST-level code such as
 * PGRST202 is not a SQLSTATE either, so both take the neutral message rather than claiming an outcome
 * the code cannot establish. Only a real SQLSTATE earns "the group was not created".
 */
function failureCode(error: { code?: unknown; message?: unknown } | null | undefined): string {
  const code = error?.code;
  if (!isSqlState(code)) return GROUP_OUTCOME_UNCONFIRMED;
  if (code === DELETED_ACCOUNT_SQLSTATE && error?.message === DELETED_ACCOUNT_SENTINEL) {
    return GROUP_MEMBER_ACCOUNT_DELETED;
  }
  return GROUP_CREATE_FAILED;
}

// ==========================================
// ⚙️ HOOK
// ==========================================

export function useCreateGroup() {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  /* ── State ───────────────────────────────────────── */
  const [loading, setLoading] = useState(false);
  const [friendsLoading, setFriendsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [userId, setUserId] = useState<string | null>(null);

  // Ref-based guard to prevent duplicate submissions
  // (refs update synchronously, unlike state which is async)
  const isSubmittingRef = useRef(false);

  // Form fields
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("USD");

  // Friends
  const [friends, setFriends] = useState<Friend[]>([]);
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);

  // Search
  const [friendSearch, setFriendSearch] = useState("");

  /* ── Derived ─────────────────────────────────────── */

  const filteredFriends = friends.filter((f) => {
    const q = friendSearch.toLowerCase().trim();
    if (!q) return true;
    return (
      f.display_name.toLowerCase().includes(q) ||
      f.username.toLowerCase().includes(q)
    );
  });

  const selectedCurrency = CURRENCIES.find((c) => c.code === currency) || CURRENCIES[0];

  /* ── Init: Get user + friends ────────────────────── */

  const initialize = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        router.replace(loginHref(currentPathWithSearch(pathname, typeof window === "undefined" ? "" : window.location.search)));
        return;
      }

      const currentUserId = session.user.id;
      setUserId(currentUserId);

      // Fetch accepted friendships where user is either sender or receiver
      const { data: friendships, error: friendshipsError } = await supabase
        .from("friendships")
        .select("requester_id, receiver_id")
        .or(`requester_id.eq.${currentUserId},receiver_id.eq.${currentUserId}`)
        .eq("status", "accepted");

      if (friendshipsError) throw friendshipsError;

      if (!friendships || friendships.length === 0) {
        setFriends([]);
        setFriendsLoading(false);
        return;
      }

      // Extract friend IDs (the other person in each friendship)
      const friendIds = friendships.map((f: { requester_id: string; receiver_id: string }) =>
        f.requester_id === currentUserId ? f.receiver_id : f.requester_id
      );

      // Remove duplicates
      const uniqueFriendIds = [...new Set(friendIds)];

      if (uniqueFriendIds.length === 0) {
        setFriends([]);
        setFriendsLoading(false);
        return;
      }

      // Fetch profiles for all friends
      const { data: profiles, error: profilesError } = await supabase
        .from("profiles")
        .select("id, display_name, username, avatar_url")
        .in("id", uniqueFriendIds);

      if (profilesError) throw profilesError;

      const friendsList: Friend[] = (profiles || []).map((p: { id: string; display_name: string | null; username: string | null; avatar_url: string | null }) => ({
        id: p.id,
        display_name: p.display_name || p.username || "User",
        username: p.username || "",
        avatar_url: p.avatar_url || "",
      }));

      // Sort alphabetically by display_name
      friendsList.sort((a, b) =>
        a.display_name.localeCompare(b.display_name)
      );

      setFriends(friendsList);
    } catch (err) {
      console.error("Failed to load friends:", err);
      setErrors({ general: "Failed to load your friends list." });
    } finally {
      setFriendsLoading(false);
    }
  }, [supabase, router, pathname]);

  useEffect(() => {
    initialize();
  }, [initialize]);

  /* ── Toggle Friend Selection ─────────────────────── */

  function toggleFriend(friendId: string) {
    setSelectedFriendIds((prev) =>
      prev.includes(friendId)
        ? prev.filter((id) => id !== friendId)
        : [...prev, friendId]
    );

    // Clear errors/success on change
    if (errors.friends) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.friends;
        return next;
      });
    }
  }

  function selectAllFriends() {
    setSelectedFriendIds(friends.map((f) => f.id));
  }

  function deselectAllFriends() {
    setSelectedFriendIds([]);
  }

  function buildNormalizedPayload() {
    return {
      name: name.trim(),
      description: description.trim(),
      currency: currency.trim().toUpperCase(),
    };
  }

  /* ── Validation ──────────────────────────────────── */

  function runValidation(): boolean {
    const result = validate(createGroupSchema, buildNormalizedPayload());

    if (!result.success) {
      setErrors(result.errors as FormErrors);
      return false;
    }

    setErrors({});
    return true;
  }

  /* ── Submit ──────────────────────────────────────── */

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    // ⛔ SUBMISSION GUARD — prevent duplicate submissions
    // Check ref first (synchronous, immune to React batching)
    if (isSubmittingRef.current) return;
    // Also check state as a fallback
    if (saving) return;

    if (!runValidation()) return;
    if (!userId) return;

    // Lock immediately — ref updates synchronously
    isSubmittingRef.current = true;
    setSaving(true);
    setErrors({});

    try {
      const normalized = buildNormalizedPayload();

      // #41: creation is one call to `create_group`
      // (supabase/migrations/20261212380000_create_group_rpc.sql). That function writes the group row,
      // the owner's membership row, the friends' rows and the `group_created` activity row inside one
      // plpgsql transaction, so a failure anywhere leaves no group behind. The two client writes this
      // replaces could leave a group with no membership row - a group the app cannot list, open or
      // delete - and they bypassed the rules `add_member_to_group` enforces for every other membership
      // write.
      //
      // The function drops the caller from p_member_ids and collapses duplicates itself; the filter
      // below is belt and braces, not the rule.
      const uniqueFriends = [...new Set(selectedFriendIds.filter((id) => id !== userId))];

      const { data: createdId, error: createError } = await supabase.rpc("create_group", {
        p_name: normalized.name,
        p_description: normalized.description || null,
        p_currency: normalized.currency,
        p_member_ids: uniqueFriends,
      });

      if (createError) {
        console.error("Create group error:", createError);
        setErrors({ general: failureCode(createError) });
        isSubmittingRef.current = false;
        return;
      }

      // The function is declared RETURNS uuid, so supabase-js hands back the id itself rather than a
      // row. An answer with no error means the function returned, which means the group and its
      // memberships committed: the client simply cannot name the id. That is not a failed creation, so
      // it takes the neutral message - claiming "not created" would contradict the database - and the
      // page does not navigate, because the id is the only address the group has.
      const newGroupId = typeof createdId === "string" ? createdId : null;

      if (!newGroupId) {
        console.error("Create group returned no usable id:", createdId);
        setErrors({ general: GROUP_OUTCOME_UNCONFIRMED });
        isSubmittingRef.current = false;
        return;
      }

      // Only now, with the id the database returned, does the page navigate.
      router.push(`/dashboard/groups/${newGroupId}`);
    } catch (err: unknown) {
      // postgrest resolves a transport failure rather than rejecting, so a rejection here is not a
      // database answer: it says nothing about what reached the server. A provider message never
      // reaches the screen - the page translates codes, so a literal would be English on /ar.
      console.error("Create group error:", err);
      setErrors({ general: failureCode(err as { code?: unknown; message?: unknown } | null) });
      // Only unlock on error — on success we redirect so it stays locked
      isSubmittingRef.current = false;
    } finally {
      setSaving(false);
    }
  }

  /* ── Cancel ──────────────────────────────────────── */

  function handleCancel() {
    router.push("/dashboard");
  }

  /* ── Return ──────────────────────────────────────── */

  return {
    // State
    loading: friendsLoading,
    saving,
    errors,
    name,
    description,
    currency,
    friends,
    filteredFriends,
    selectedFriendIds,
    friendSearch,
    selectedCurrency,
    currencies: CURRENCIES,

    // Actions
    setName,
    setDescription,
    setCurrency,
    setFriendSearch,
    toggleFriend,
    selectAllFriends,
    deselectAllFriends,
    handleSubmit,
    handleCancel,
  };
}