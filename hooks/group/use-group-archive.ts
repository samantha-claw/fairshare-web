"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useCallback, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";

// ==========================================
// ⚙️ LOGIC & STATE
// ==========================================

/** The SQLSTATE `archive_group` raises for a caller who is not the group's owner. */
const NOT_OWNER_CODE = "42501";
/** The SQLSTATE `archive_group` raises when the id no longer names a group. */
const NOT_FOUND_CODE = "P0255";

export type ArchiveGroupFailure = "notOwner" | "notFound" | "failed";

type ArchiveResult = { archived_at: string; already_archived: boolean };

/**
 * The owner's archive action.
 *
 * #477: archiving is the route out of a group that has settled money and therefore can never be
 * deleted - the settlement can no longer be cancelled and no policy allows removing it. The function
 * is idempotent and returns the timestamp, so a second press says "already archived" with the same
 * instant rather than looking like a failure.
 *
 * The refusals are mapped from SQLSTATE, not from prose: `42501` is "not signed in or not the owner",
 * `P0255` is "no such group". Both are shown inline by the caller, in the same place the delete
 * refusal appears (#473), because neither is a transient error a toast can carry.
 */
export function useArchiveGroup(groupId: string) {
  const router = useRouter();
  const supabase = createClient();

  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<ArchiveGroupFailure | null>(null);
  const [alreadyArchived, setAlreadyArchived] = useState(false);

  const archiveGroup = useCallback(async (): Promise<boolean> => {
    setArchiving(true);
    setArchiveError(null);

    try {
      const { data, error } = await supabase.rpc("archive_group", { _group_id: groupId });

      if (error) {
        if (error.code === NOT_OWNER_CODE) setArchiveError("notOwner");
        else if (error.code === NOT_FOUND_CODE) setArchiveError("notFound");
        else setArchiveError("failed");
        return false;
      }

      const result = (data ?? null) as ArchiveResult | null;
      setAlreadyArchived(result?.already_archived ?? false);

      // The group is read-only from here, so the settings page it was archived from is not where the
      // person should stay: they are sent to the dashboard, which no longer lists the group.
      router.replace("/dashboard");
      return true;
    } catch {
      setArchiveError("failed");
      return false;
    } finally {
      setArchiving(false);
    }
  }, [groupId, router, supabase]);

  return { archiveGroup, archiving, archiveError, alreadyArchived };
}
