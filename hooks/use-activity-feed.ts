"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { ActivityFeedRow } from "@/lib/activity/feed";

// ==========================================
// 🧩 TYPES
// ==========================================

/** How many rows one request asks for. A page, not a cap: the surface has its own navigation. */
export const ACTIVITY_PAGE_SIZE = 20;

/**
 * The cursor is `(created_at, id)` of the last row rendered, plus the snapshot `as_of`.
 *
 * `as_of` is minted by the server on the first page and sent back on every later one. It is what
 * makes the key stable: a settlement that takes a new step while the reader is paging would otherwise
 * move its anchor timestamp forward and come back a second time. Bounding every page to the first
 * page's `now()` means a later step cannot enter the snapshot at all.
 */
interface ActivityCursor {
  as_of: string;
  created_at: string;
  id: string;
}

/** What `activity_feed(...)` is expected to return. */
interface ActivityFeedResponse {
  as_of: string;
  rows: ActivityFeedRow[];
}

// ==========================================
// ⚙️ LOGIC
// ==========================================

/**
 * Reads the cross-group feed.
 *
 * The RPC is DB's - `activity_feed(_group_id, _before, _before_id, _limit, _as_of)` - and is **not in
 * this tree yet** when this page was built, so the call is written against that signature and the
 * response shape this page needs: `{ as_of, rows }`. There is deliberately no client-side collapse:
 * collapsing after the limit returns short pages at the seams, which API ruled out.
 */
export function useActivityFeed(groupId?: string) {
  const supabase = createClient();
  const [rows, setRows] = useState<ActivityFeedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState<ActivityCursor | null>(null);
  const [exhausted, setExhausted] = useState(false);
  // The first page's snapshot, held for the life of the view. Reset only by a reload.
  const asOfRef = useRef<string | null>(null);

  const request = useCallback(
    async (before: { created_at: string; id: string } | null, asOf: string | null) => {
      const { data, error } = await supabase.rpc("activity_feed", {
        _group_id: groupId ?? null,
        _before: before?.created_at ?? null,
        _before_id: before?.id ?? null,
        _limit: ACTIVITY_PAGE_SIZE,
        _as_of: asOf,
      });
      if (error) throw error;
      return (data ?? null) as ActivityFeedResponse | null;
    },
    [supabase, groupId]
  );

  const loadFirstPage = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const page = await request(null, null);
      const pageRows = page?.rows ?? [];
      asOfRef.current = page?.as_of ?? null;
      setRows(pageRows);
      setExhausted(pageRows.length < ACTIVITY_PAGE_SIZE);
      const last = pageRows[pageRows.length - 1];
      setCursor(
        last && page?.as_of ? { as_of: page.as_of, created_at: last.created_at, id: last.id } : null
      );
    } catch (err) {
      console.error("Failed to load activity:", err);
      setRows([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [request]);

  const loadMore = useCallback(async () => {
    if (!cursor || exhausted || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await request(
        { created_at: cursor.created_at, id: cursor.id },
        asOfRef.current ?? cursor.as_of
      );
      const pageRows = page?.rows ?? [];
      setRows((prev) => [...prev, ...pageRows]);
      setExhausted(pageRows.length < ACTIVITY_PAGE_SIZE);
      const last = pageRows[pageRows.length - 1];
      if (last) setCursor({ as_of: cursor.as_of, created_at: last.created_at, id: last.id });
    } catch (err) {
      console.error("Failed to load more activity:", err);
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, exhausted, loadingMore, request]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  return { rows, loading, loadingMore, failed, exhausted, loadMore, reload: loadFirstPage };
}
