"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useState, useEffect, useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/modal";
import {
  Users,
  Loader2,
  CheckCircle2,
  AlertCircle,
  LogIn,
  Globe,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";

// ==========================================
// 🧩 TYPES
// ==========================================
interface JoinGroupConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  groupId: string;
  token?: string | null;
}

/**
 * The fields this modal reads off a group preview. It arrives from two places - the token RPC and the
 * legacy `groups` select - so it is typed by what is read, not by either query's shape.
 */
interface GroupPreview {
  id: string;
  name: string;
  currency?: string | null;
  owner_id?: string | null;
  owner_display_name?: string | null;
  member_count?: number | null;
}

interface GroupInfo {
  id: string;
  name: string;
  currency: string;
  memberCount: number;
  ownerName: string;
}

type ModalState =
  | "loading"
  | "ready"
  | "joining"
  | "success"
  | "already_member"
  | "invalid_token"
  | "error";

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function JoinGroupConfirmModal({
  isOpen,
  onClose,
  groupId,
  token = null,
}: JoinGroupConfirmModalProps) {
  const t = useTranslations("joinGroupConfirmModal");
  const [state, setState] = useState<ModalState>("loading");
  const [groupInfo, setGroupInfo] = useState<GroupInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const router = useRouter();
  const supabase = createClient();

  // ── Fetch group details on open ──────────────────────
  useEffect(() => {
    if (!isOpen || !groupId) return;

    setState("loading");
    setErrorMsg("");

    async function fetchGroup() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          setErrorMsg(t("signInRequired"));
          setState("error");
          return;
        }

        // Check if already a member
        const { data: existing } = await supabase
          .from("group_members")
          .select("user_id")
          .eq("group_id", groupId)
          .eq("user_id", user.id)
          .maybeSingle();

        let groupData: GroupPreview | null = null;

        if (token) {
          // SECURE PATH: Validate token via RPC
          const { data: rpcResult, error: rpcError } = await supabase.rpc(
            "get_group_preview_with_token",
            { p_group_id: groupId, p_token: token }
          );

          if (rpcError) {
            console.error("Token validation RPC error:", rpcError);
            if (
              rpcError.message.includes("Invalid") ||
              rpcError.message.includes("token") ||
              rpcError.message.includes("expired")
            ) {
              setState("invalid_token");
              setErrorMsg(t("invalidTokenMsg"));
              return;
            }
            setErrorMsg(rpcError.message || t("somethingWrong"));
            setState("error");
            return;
          }

          if (!rpcResult) {
            setState("invalid_token");
            setErrorMsg(t("invalidTokenMsg"));
            return;
          }

          // The RPC's declared return type is the database's, which the client sees as `unknown`:
          // this is the one place the modal says which fields it expects back.
          groupData =
            typeof rpcResult === "object" && !Array.isArray(rpcResult)
              ? (rpcResult as GroupPreview)
              : Array.isArray(rpcResult) && rpcResult.length > 0
                ? (rpcResult[0] as GroupPreview)
                : null;

          if (!groupData) {
            setState("invalid_token");
            setErrorMsg(t("invalidTokenMsg"));
            return;
          }
        } else {
          // LEGACY PATH: Direct query
          const { data: group, error: groupErr } = await supabase
            .from("groups")
            .select("id, name, currency, owner_id")
            .eq("id", groupId)
            .single();

          if (groupErr || !group) {
            setErrorMsg(t("groupNotFound"));
            setState("error");
            return;
          }
          groupData = group;
        }

        // Both branches above return when they find nothing, but each assignment happens inside its
        // own block, so the narrowing is done once here, in the scope that reads the value.
        if (!groupData) {
          setState("invalid_token");
          setErrorMsg(t("invalidTokenMsg"));
          return;
        }
        const preview = groupData;

        // Already a member
        if (existing) {
          setState("already_member");
          setGroupInfo({
            id: preview.id,
            name: preview.name,
            currency: preview.currency || "USD",
            memberCount: 0,
            ownerName: "",
          });
          return;
        }

        // Member count. #275: the token RPC returns the real count, because the client cannot read
        // it - `members_select` is `user_id = auth.uid() OR is_owner_of(group_id) OR
        // is_member_of(group_id)`, so a stranger holding an invite was answered 0 and the screen said
        // "No members yet" on a group with members. The direct count stays only as the fallback for
        // the legacy no-token path, where no RPC has answered and the caller can read the table.
        let memberCount: number | null = null;
        const rpcMemberCount = Number(preview.member_count);
        if (preview.member_count !== null && preview.member_count !== undefined && Number.isFinite(rpcMemberCount)) {
          memberCount = rpcMemberCount;
        } else {
          const { count } = await supabase
            .from("group_members")
            .select("*", { count: "exact", head: true })
            .eq("group_id", groupId);
          memberCount = count ?? null;
        }

        // Owner name. #275: the token RPC already returns the owner's display name, because it is
        // the only thing that may show it to a non-member - reading `profiles` from here is refused
        // by RLS before the join, which is why this screen said "Unknown" for a named owner. The
        // direct read stays as the fallback for the legacy no-token path, where nothing supplies it.
        let ownerName = t("unknownOwner");
        const rpcOwnerName =
          typeof preview.owner_display_name === "string"
            ? preview.owner_display_name.trim()
            : "";
        if (rpcOwnerName) {
          ownerName = rpcOwnerName;
        } else if (preview.owner_id) {
          const { data: ownerProfile } = await supabase
            .from("profiles")
            .select("display_name")
            .eq("id", preview.owner_id)
            .single();
          ownerName = ownerProfile?.display_name || t("unknownOwner");
        }

        setGroupInfo({
          id: preview.id,
          name: preview.name,
          currency: preview.currency || "USD",
          memberCount: memberCount ?? 0,
          ownerName,
        });
        setState("ready");
      } catch (err) {
        console.error("Fetch group error:", err);
        setErrorMsg(t("somethingWrong"));
        setState("error");
      }
    }

    fetchGroup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, groupId, token]);

  // ── Join group ───────────────────────────────────────
  const handleJoin = useCallback(async () => {
    setState("joining");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setErrorMsg(t("authRequired"));
        setState("error");
        return;
      }

      if (token) {
        const { error } = await supabase.rpc("join_group_securely", {
          p_group_id: groupId,
          p_token: token,
        });
        if (error) {
          if (error.message.includes("already a member")) {
            setState("already_member");
            return;
          }
          throw new Error(error.message);
        }
      } else {
        setState("error");
        setErrorMsg(t("missingToken"));
        return;
      }

      setState("success");
      setTimeout(() => {
        onClose();
        router.push(`/dashboard/groups/${groupId}`);
        router.refresh();
      }, 1500);
    } catch (err) {
      console.error("Join error:", err);
      setState("error");
      // `catch (err)` is `unknown`; read the message once rather than annotating the binding `any`.
      const message = err instanceof Error ? err.message : "";
      setErrorMsg(message || t("failedToJoin"));
    }
  }, [supabase, groupId, token, router, onClose]);

  // ── Go to group ──────────────────────────────────────
  const handleGoToGroup = useCallback(() => {
    onClose();
    router.push(`/dashboard/groups/${groupId}`);
  }, [onClose, router, groupId]);

  // ── Prevent closing while joining ────────────────────
  const handleClose = useCallback(() => {
    if (state === "joining") return;
    onClose();
  }, [state, onClose]);

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t("title")} maxWidth="sm">
      {/* ── Loading ── */}
      {state === "loading" && (
        <div className="flex flex-col items-center justify-center px-6 py-16">
          <Loader2 className="mb-3 h-8 w-8 animate-spin text-text-primary" />
          <p className="text-sm text-text-secondary">
            {token ? t("verifyingToken") : t("loadingDetails")}
          </p>
        </div>
      )}

      {/* ── Ready ── */}
      {state === "ready" && groupInfo && (
        <div className="px-6 py-8">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50">
              <Users className="h-8 w-8 text-text-primary" />
            </div>
            <h2 className="text-xl font-bold text-text-primary">{t("joinGroupTitle")}</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {t("invitedToJoin")}
            </p>
          </div>

          <div className="mt-5 rounded-2xl border border-border bg-surface-2 p-4">
            <h3 className="text-lg font-bold text-text-primary">
              {groupInfo.name}
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-text-secondary">
              <span className="flex items-center gap-1">
                <Users className="h-4 w-4" />
                {t("members", { count: groupInfo.memberCount })}
              </span>
              <span className="flex items-center gap-1">
                <Globe className="h-4 w-4" />
                {groupInfo.currency}
              </span>
            </div>
            <p className="mt-2 text-xs text-text-tertiary">
              {t("createdBy", { name: groupInfo.ownerName })}
            </p>

            {token && (
              <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span className="text-[11px] font-medium text-emerald-700">
                  {t("verifiedInvite")}
                </span>
              </div>
            )}
          </div>

          <div className="mt-6 flex gap-3">
            <button
              onClick={handleClose}
              className="flex-1 rounded-xl border border-border bg-surface py-3 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
            <button
              onClick={handleJoin}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition-all hover:shadow-xl active:scale-[0.98]"
            >
              <LogIn className="h-4 w-4" />
              {t("joinGroup")}
            </button>
          </div>
        </div>
      )}

      {/* ── Joining ── */}
      {state === "joining" && (
        <div className="flex flex-col items-center justify-center px-6 py-16">
          <Loader2 className="mb-3 h-8 w-8 animate-spin text-text-primary" />
          <p className="text-sm font-medium text-text-primary">{t("joiningGroup")}</p>
        </div>
      )}

      {/* ── Success ── */}
      {state === "success" && (
        <div className="flex flex-col items-center justify-center px-6 py-16">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50">
            <CheckCircle2 className="h-8 w-8 text-emerald-600" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">{t("successTitle")}</h3>
          <p className="mt-1 text-sm text-text-secondary">
            {t("redirecting")}
          </p>
        </div>
      )}

      {/* ── Already Member ── */}
      {state === "already_member" && groupInfo && (
        <div className="px-6 py-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-blue-50">
            <Users className="h-8 w-8 text-text-primary" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">
            {t("alreadyMember")}
          </h3>
          <p className="mt-1 text-sm text-text-secondary">
            {t("alreadyInGroup", { name: groupInfo.name })}
          </p>
          <button
            onClick={handleGoToGroup}
            className="mt-5 w-full rounded-xl bg-text-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
          >
            {t("goToGroup")}
          </button>
        </div>
      )}

      {/* ── Invalid Token ── */}
      {state === "invalid_token" && (
        <div className="px-6 py-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
            <ShieldAlert className="h-8 w-8 text-amber-500" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">
            {t("invalidInvite")}
          </h3>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-text-secondary">
            {errorMsg}
          </p>
          <button
            onClick={handleClose}
            className="mt-5 w-full rounded-xl bg-surface-2 py-3 text-sm font-semibold text-text-primary transition-colors hover:bg-gray-200"
          >
            {t("close")}
          </button>
        </div>
      )}

      {/* ── Error ── */}
      {state === "error" && (
        <div className="px-6 py-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-50">
            <AlertCircle className="h-8 w-8 text-red-500" />
          </div>
          <h3 className="text-lg font-bold text-text-primary">{t("unableToJoin")}</h3>
          <p className="mt-2 text-sm text-text-secondary">{errorMsg}</p>
          <button
            onClick={handleClose}
            className="mt-5 w-full rounded-xl bg-surface-2 py-3 text-sm font-semibold text-text-primary transition-colors hover:bg-gray-200"
          >
            {t("close")}
          </button>
        </div>
      )}
    </Modal>
  );
}
