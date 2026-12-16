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
  GROUP_MEMBERS_FAILED,
  GROUP_CLEANUP_FAILED,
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

// #40 — the two creation failures are reported as codes and the create page translates them. They live
// in lib/groups/create-group-error.ts so the mapping can be tested without rendering the page.
export { GROUP_MEMBERS_FAILED, GROUP_CLEANUP_FAILED, GROUP_OUTCOME_UNCONFIRMED };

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

      // 1. Create the group
      const { data: groupData, error: groupError } = await supabase
        .from("groups")
        .insert({
          name: normalized.name,
          description: normalized.description || null,
          currency: normalized.currency,
          owner_id: userId,
        })
        .select("id")
        .single();

      if (groupError) throw groupError;

      if (!groupData) {
        throw new Error("Group was created but no ID was returned.");
      }

      const groupId = groupData.id;

      // 2 & 3. Insert owner and friends safely
      const uniqueFriends = selectedFriendIds.filter((id) => id !== userId);

      const memberInserts = [
        { group_id: groupId, user_id: userId, role: "owner" },
        ...uniqueFriends.map((friendId) => ({
          group_id: groupId,
          user_id: friendId,
          role: "member",
        })),
      ];

      const { error: membersError } = await supabase
        .from("group_members")
        .upsert(memberInserts, { onConflict: "group_id,user_id", ignoreDuplicates: true });

      // #40 — the members write is part of creation, not a follow-up. A group row with no membership
      // row cannot be reached by the app: get_group_details raises "Not a member of this group" and the
      // dashboard lists groups by joining group_members, so the owner would be left with a group that
      // exists in the table and nowhere in the UI. Discard the row and report a failed creation.
      // The realistic failures here are a dropped connection, a database error, or the foreign key to a
      // friend who was removed meanwhile; the RLS silent-refusal case belongs to the delete below.
      if (membersError) {
        console.error("Members insert error:", membersError);

        // The delete can fail three ways: an error response, a refusal that matches no row (RLS
        // refuses a row without an error), or a rejection that never returns a response at all. All
        // three leave the row behind, so all three take the same path.
        let groupRemoved = false;
        try {
          const { data: deletedGroups, error: deleteError } = await supabase
            .from("groups")
            .delete()
            .eq("id", groupId)
            .select("id");

          groupRemoved =
            !deleteError && Array.isArray(deletedGroups) && deletedGroups.length > 0;
        } catch (cleanupError) {
          console.error("Group cleanup error:", cleanupError);
        }

        if (!groupRemoved) {
          // The id is the only handle on a row the app cannot show, and no user-facing flow consumes
          // it, so it belongs in the log rather than in the form.
          console.error("Group left behind after a failed creation:", groupId);
        }

        // postgrest-js resolves a transport failure as { error, data: null, status: 0 } instead of
        // rejecting, so a members error can arrive after the write committed on the server and the
        // connection dropped. A server-answered error carries a Postgres code; a dropped connection
        // does not. Only the second is an outcome this code cannot establish, so it gets its own
        // neutral message rather than a claim about what the group is or where it will appear.
        const answeredByServer = Boolean(membersError.code);

        setErrors({
          general: groupRemoved
            ? GROUP_MEMBERS_FAILED
            : answeredByServer
              ? GROUP_CLEANUP_FAILED
              : GROUP_OUTCOME_UNCONFIRMED,
        });
        isSubmittingRef.current = false;
        return;
      }

      // 4. Redirect to the new group
      router.push(`/dashboard/groups/${groupId}`);
    } catch (err: any) {
      console.error("Create group error:", err);
      setErrors({
        general: err.message || "Failed to create group. Please try again.",
      });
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