"use client";

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import type { RealtimeChannel } from "@supabase/supabase-js";

/**
 * Subscribes to realtime Postgres changes for the group.
 * Uses refs for `refetch` to avoid tearing down the channel
 * every time the callback reference changes.
 */
export function useGroupRealtime(groupId: string, refetch: () => void) {
  const supabase = createClient();
  const channelRef = useRef<RealtimeChannel | null>(null);

  // Always point to the latest refetch without re-running the effect
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  });

  useEffect(() => {
    const handler = () => refetchRef.current();

    const channel = supabase
      .channel(`group-details-${groupId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "expenses",
          filter: `group_id=eq.${groupId}`,
        },
        handler
      )
      // #44: there used to be a listener on `expense_splits` here, with no filter, so any split
      // change anywhere refetched every open group. It is gone rather than filtered because the table
      // has no `group_id` to filter on, and it is not needed: every write to `expense_splits` happens
      // inside the same transaction as a write to its parent `expenses` row (add_expense inserts the
      // expense before its splits, update_expense updates it before rewriting them, delete_expense
      // removes it and the splits cascade), and that listener above is filtered by `group_id`. A split
      // cannot change without the row this channel already watches changing with it.
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "settlements",
          filter: `group_id=eq.${groupId}`,
        },
        handler
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "activity_log",
          filter: `group_id=eq.${groupId}`,
        },
        handler
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "group_members",
          filter: `group_id=eq.${groupId}`,
        },
        handler
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
      }
    };
  }, [groupId, supabase]);
}