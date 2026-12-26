"use client";

import { useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { isArchivedGroupRefusal } from "@/lib/group-archive";
import { useTranslations } from "next-intl";
import type { Member, InvitableFriend } from "@/types/group";

/**
 * Manages the add-member modal, the invitable-friends list, and member add/remove actions. The
 * modal's search box filters that list in the browser; nothing here searches the user table.
 */
export function useGroupMembers(
  groupId: string,
  members: Member[],
  refetch: () => void
) {
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");
  const tc = useTranslations("confirm");

  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);
  const [invitableFriends, setInvitableFriends] = useState<
    InvitableFriend[]
  >([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [addingMember, setAddingMember] = useState<string | null>(null);

  // #30: the search box filters the invitable-friend list in the modal; it does not query
  // `profiles`. That query interpolated the term into a LIKE pattern unescaped, applied no
  // `is_public` filter, and returned five rows per keystroke to any signed-in user - and its
  // results were never rendered. Nothing here reads the user table now, so there is nothing to
  // enumerate and no wildcard to smuggle through.
  const [searchTerm, setSearchTerm] = useState("");

  const fetchInvitableFriends = useCallback(async () => {
    setLoadingFriends(true);
    try {
      const { data, error: friendsError } = await supabase.rpc(
        "get_friends_to_invite",
        { _group_id: groupId }
      );
      if (friendsError) throw friendsError;
      setInvitableFriends((data as InvitableFriend[]) || []);
    } catch (err) {
      console.error("Failed to load invitable friends:", err);
    } finally {
      setLoadingFriends(false);
    }
  }, [supabase, groupId]);

  const openMemberModal = useCallback(() => {
    setIsMemberModalOpen(true);
    setSearchTerm("");
    fetchInvitableFriends();
  }, [fetchInvitableFriends]);

  const handleAddMember = useCallback(
    async (targetUserId: string) => {
      setAddingMember(targetUserId);
      try {
        const { error: addError } = await supabase.rpc(
          "add_member_to_group",
          { _group_id: groupId, _user_id: targetUserId }
        );

        if (addError) {
          toast.error(isArchivedGroupRefusal(addError) ? t("archivedReadOnly") : addError.message);
          return;
        }

        setInvitableFriends((prev) =>
          prev.filter((f) => f.friend_id !== targetUserId)
        );

        await refetch();
      } catch (err) {
        console.error(err);
      } finally {
        setAddingMember(null);
      }
    },
    [groupId, supabase, refetch, toast, t]
  );

  const handleRemoveMember = useCallback(
    async (memberId: string, memberName: string, memberUsername: string) => {
      // #438: the handle is the part that makes the confirm unique. A display name is free text with
      // no uniqueness constraint - two members of the same group can share one - so it travels beside
      // the handle when there is one, and the handle alone when there is not.
      const confirmed = await toast.confirm(
        memberName && memberName !== memberUsername
          ? tc("removeMemberTitle", { name: memberName, handle: memberUsername })
          : tc("removeMemberTitleHandleOnly", { handle: memberUsername }),
        {
          confirmLabel: tc("remove"),
          cancelLabel: tc("cancel")
        }
      );
      if (!confirmed) return;

      const { error: removeError } = await supabase.rpc(
        "remove_member_from_group",
        { _group_id: groupId, _user_id: memberId }
      );

      if (removeError) {
        toast.error(isArchivedGroupRefusal(removeError) ? t("archivedReadOnly") : removeError.message);
      } else {
        refetch();
      }
    },
    [groupId, supabase, refetch, toast, tc, t]
  );

  return {
    isMemberModalOpen,
    setIsMemberModalOpen,
    invitableFriends,
    loadingFriends,
    addingMember,
    searchTerm,
    setSearchTerm,
    openMemberModal,
    handleAddMember,
    handleRemoveMember,
  };
}