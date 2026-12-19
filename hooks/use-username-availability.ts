"use client";

// #366 — typing-time username availability for the profile-edit form.
//
// The hard case is the user's own name. Typing it into the field asks `username_available`, which
// answers false, because the row it finds is theirs - so a naive reuse of the register check would
// tell a person their own username is taken. This hook compares against the name the form loaded and
// short-circuits to "own" without asking: no request, no message, and no suggestion chips offering
// to replace a name that is already theirs.
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { USERNAME_PATTERN, checkUsernameAvailable, suggestUsernames } from "@/lib/username-availability";

export type UsernameStatus = "idle" | "checking" | "available" | "taken" | "own" | "error";

export interface UsernameAvailability {
  status: UsernameStatus;
  suggestions: string[];
  check: (username: string) => void;
  choose: () => void;
  reset: () => void;
}

export function useUsernameAvailability(
  supabase: SupabaseClient,
  ownUsername: string | null,
  generate: (base: string) => string[],
  debounceMs = 500
): UsernameAvailability {
  const [status, setStatus] = useState<UsernameStatus>("idle");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRef = useRef("");

  const clear = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    latestRef.current = "";
  }, []);

  useEffect(() => clear, [clear]);

  const check = useCallback(
    (username: string) => {
      clear();

      const trimmed = username.trim().toLowerCase();
      const own = (ownUsername ?? "").trim().toLowerCase();

      if (!trimmed || !USERNAME_PATTERN.test(trimmed)) {
        setStatus("idle");
        setSuggestions([]);
        return;
      }

      // `ownUsername` is null until the profile loads, and in that window the own-name guard cannot
      // fire, so a user could briefly see their own name read as taken. The page renders a skeleton
      // until the profile arrives, so that window is not reachable from the form - recorded here so
      // the next person does not have to work out whether it is a bug.
      if (own && trimmed === own) {
        // Their own name is not a conflict, and it is not news either.
        setStatus("own");
        setSuggestions([]);
        return;
      }

      setStatus("checking");
      setSuggestions([]);
      latestRef.current = trimmed;

      debounceRef.current = setTimeout(async () => {
        if (latestRef.current !== trimmed) return;
        try {
          const available = await checkUsernameAvailable(supabase, trimmed);
          if (latestRef.current !== trimmed) return;

          if (available === null) {
            setStatus("error");
            return;
          }
          if (available) {
            setStatus("available");
            return;
          }

          setStatus("taken");
          const free = await suggestUsernames(supabase, trimmed, generate);
          if (latestRef.current === trimmed) setSuggestions(free);
        } catch {
          if (latestRef.current === trimmed) setStatus("error");
        }
      }, debounceMs);
    },
    [supabase, ownUsername, generate, debounceMs, clear]
  );

  const choose = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    latestRef.current = "";
    setStatus("available");
    setSuggestions([]);
  }, []);

  const reset = useCallback(() => {
    clear();
    setStatus("idle");
    setSuggestions([]);
  }, [clear]);

  return { status, suggestions, check, choose, reset };
}
