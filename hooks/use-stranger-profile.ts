"use client";

// #193: the stranger view's only read path.
//
// The by-id page reads `profiles` under RLS, where a private row and a missing row both come back empty,
// so it cannot tell them apart and says nothing about which case it is. This route does not read
// `profiles` at all: `find_user_by_exact_username` is `SECURITY DEFINER`, authenticated-only, exact-match
// and self-excluding, and it returns the four fields the view shows - id, username, display_name,
// avatar_url - for a profile the viewer cannot read. Nothing here widens a policy.
//
// An empty result and a failed call land on the same state on purpose: the view must not be a faster
// existence oracle than the search card, so the caller cannot distinguish "no such username" from "the
// lookup failed".
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export interface StrangerProfileRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export type StrangerProfileState =
  | { status: "loading" }
  | { status: "found"; profile: StrangerProfileRow }
  | { status: "not_found" };

const NOT_FOUND: StrangerProfileState = { status: "not_found" };

export function useStrangerProfile(username: string | null) {
  const [state, setState] = useState<StrangerProfileState>({ status: "loading" });

  const load = useCallback(async () => {
    const name = (username ?? "").trim();
    if (!name) {
      setState(NOT_FOUND);
      return;
    }
    const supabase = createClient();
    const { data, error } = await supabase.rpc("find_user_by_exact_username", { _username: name });
    if (error || !data) {
      // One state for both: an error must not be distinguishable from an absent row.
      setState(NOT_FOUND);
      return;
    }
    const row = (Array.isArray(data) ? data[0] : data) as StrangerProfileRow | undefined;
    if (!row || typeof row.id !== "string" || typeof row.username !== "string") {
      setState(NOT_FOUND);
      return;
    }
    setState({ status: "found", profile: row });
  }, [username]);

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    void load().then(() => {
      if (!live) return;
    });
    return () => {
      live = false;
    };
  }, [load]);

  return state;
}
