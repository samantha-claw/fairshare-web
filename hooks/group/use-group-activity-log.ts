"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { ActivityLogRow } from "@/types/group";

// ==========================================
// ⚙️ LOGIC
// ==========================================

/**
 * #265: how many rows the group surface shows. A cap rather than a page, because this is a small
 * read-only list on an existing tab, not a feed with its own navigation.
 */
export const GROUP_ACTIVITY_LIMIT = 20;

/**
 * Reads `activity_log` for one group, newest first. Nothing in the app read this table before #265.
 * The page wires `refetch` into the group's realtime subscription, so a row written while the tab is
 * open (a transfer, a member change) appears without a reload.
 */
export function useGroupActivityLog(groupId: string | undefined) {
  const supabase = createClient();
  const [rows, setRows] = useState<ActivityLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  // A refusal is a state the surface has to be able to show: until #266's grant is applied on an
  // environment, this query is exactly what used to be impossible to run.
  const [failed, setFailed] = useState(false);

  const fetchRows = useCallback(async () => {
    if (!groupId) {
      setRows([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("activity_log")
        .select("id, action, metadata, created_at, user_id")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false })
        .limit(GROUP_ACTIVITY_LIMIT);

      if (error) throw error;

      setRows((data ?? []) as ActivityLogRow[]);
      setFailed(false);
    } catch (err) {
      console.error("Failed to load group activity:", err);
      setRows([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [groupId, supabase]);

  useEffect(() => {
    void fetchRows();
  }, [fetchRows]);

  return { rows, loading, failed, refetch: fetchRows };
}
