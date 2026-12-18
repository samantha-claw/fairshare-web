"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";
import { validate } from "@/lib/validate";
import { safeNextPath } from "@/lib/auth/safe-next";
import { signInSchema, signUpSchema } from "@/lib/validations";
import { rememberSignupUsername } from "@/lib/signup-username";

// ─── Types ────────────────────────────────────────────────────
interface AuthError {
  message: string;
  field?:
    | "email"
    | "password"
    | "confirm_password"
    | "username"
    | "full_name"
    | "general";
}

interface SignUpPayload {
  email: string;
  password: string;
  confirmPassword: string;
  username: string;
  fullName: string;
}

interface SignInPayload {
  email: string;
  password: string;
}

export type UsernameStatus =
  | "idle"
  | "checking"
  | "available"
  | "taken"
  | "error";

// ─── Suggestion Generator ─────────────────────────────────────
function generateCandidates(base: string): string[] {
  const shortYear = String(new Date().getFullYear()).slice(2);
  const rand2 = () => Math.floor(Math.random() * 90) + 10;
  const rand3 = () => Math.floor(Math.random() * 900) + 100;
  const rand4 = () => Math.floor(Math.random() * 9000) + 1000;

  const candidates = new Set<string>([
    `${base}${rand2()}`,
    `${base}${rand3()}`,
    `${base}${rand4()}`,
    `${base}_${rand2()}`,
    `${base}_sd`,
    `${base}_eg`,
    `${base}_x`,
    `${base}_pro`,
    `${base}_go`,
    `${base}_io`,
    `${base}${shortYear}`,
    `${base}_${shortYear}`,
  ]);

  const regex = /^[a-z0-9_]{3,30}$/;
  return [...candidates].filter((c) => regex.test(c));
}

// ─── Hook ─────────────────────────────────────────────────────
export function useAuth() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);

  const [usernameStatus, setUsernameStatus] =
    useState<UsernameStatus>("idle");
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);

  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const latestCheckRef = useRef<string>("");

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const clearError = useCallback(() => setError(null), []);

  // ─── CHECK USERNAME (debounced, 500 ms) ─────────────────────
  const checkUsername = useCallback(
    (username: string) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);

      const trimmed = username.trim().toLowerCase();
      const usernameRegex = /^[a-z0-9_]{3,30}$/;

      if (!trimmed || !usernameRegex.test(trimmed)) {
        setUsernameStatus("idle");
        setUsernameSuggestions([]);
        latestCheckRef.current = "";
        return;
      }

      setUsernameStatus("checking");
      setUsernameSuggestions([]);
      latestCheckRef.current = trimmed;

      debounceRef.current = setTimeout(async () => {
        if (latestCheckRef.current !== trimmed) return;

        try {
          // #62: `profiles` is readable only by an authenticated role, so querying it from the
          // register page returned zero rows for every name and every name read as available. The
          // question is now asked of the one function that can answer it before a session exists
          // (20261212350000), and it answers with a boolean and nothing else.
          const { data: available, error: lookupErr } = await supabase.rpc(
            "username_available",
            { _username: trimmed }
          );

          if (latestCheckRef.current !== trimmed) return;

          if (lookupErr || typeof available !== "boolean") {
            // An error, or a shape we do not understand, is not "available". Saying so is the whole
            // point of the issue: a green tick that means nothing is worse than no tick.
            setUsernameStatus("error");
            return;
          }

          if (available) {
            setUsernameStatus("available");
            setUsernameSuggestions([]);
            return;
          }

          setUsernameStatus("taken");

          // Suggestions are asked the same question one name at a time. Reading `profiles.username`
          // in bulk was the other blind query, and it would have been a way to enumerate usernames
          // the moment any policy let it through. Six candidates, three kept: enough to offer a
          // choice without turning a keystroke into a burst of calls.
          const candidates = generateCandidates(trimmed).slice(0, 6);
          const answers = await Promise.all(
            candidates.map((candidate) =>
              supabase.rpc("username_available", { _username: candidate })
            )
          );

          if (latestCheckRef.current !== trimmed) return;

          const free = candidates
            .filter((_, index) => answers[index]?.data === true && !answers[index]?.error)
            .slice(0, 3);

          setUsernameSuggestions(free);
        } catch {
          if (latestCheckRef.current === trimmed) {
            setUsernameStatus("error");
          }
        }
      }, 500);
    },
    [supabase]
  );

  const selectSuggestion = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setUsernameStatus("available");
    setUsernameSuggestions([]);
  }, []);

  const resetUsernameCheck = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    latestCheckRef.current = "";
    setUsernameStatus("idle");
    setUsernameSuggestions([]);
  }, []);

  // ─── SIGN IN (with ?next= redirect support) ────────────────
  const signIn = useCallback(
    async ({ email, password }: SignInPayload) => {
      setLoading(true);
      setError(null);

      try {
        const signInResult = validate(signInSchema, { email, password });
        if (!signInResult.success) {
          const [key, message] = Object.entries(signInResult.errors)[0];
          const field = (key === "email" || key === "password") ? key as "email" | "password" : "general";
          setError({ message, field });
          setLoading(false);
          return;
        }

        const { data, error: authError } =
          await supabase.auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password,
          });

        if (authError) {
          let friendlyMessage = authError.message;
          if (authError.message.includes("Invalid login credentials")) {
            friendlyMessage =
              "Invalid email or password. Please check your credentials.";
          } else if (authError.message.includes("Email not confirmed")) {
            friendlyMessage =
              "Please verify your email address before signing in.";
          }

          setError({ message: friendlyMessage, field: "general" });
          setLoading(false);
          return;
        }

        if (data.session) {
          // ── Read ?next= param for post-login redirect ──
          // This is critical for invite flows:
          //   /login?next=/join?id=GROUP_ID&token=TOKEN
          // Without this, users who click an invite link while
          // logged out would lose the invite context after login.
          //
          // #29: safeNextPath is the gate. A leading "/" alone let
          // //evil.example and /\evil.example through, and Next follows
          // both off-site; anything that is not a same-origin app path
          // now lands on the dashboard instead.
          const params = new URLSearchParams(window.location.search);
          const redirectTo = safeNextPath(params.get("next"));

          router.push(redirectTo);
          router.refresh();
        }
      } catch {
        setError({
          message: "An unexpected error occurred. Please try again.",
          field: "general",
        });
      } finally {
        setLoading(false);
      }
    },
    [supabase, router]
  );

  // ─── SIGN UP ────────────────────────────────────────────────
  const signUp = useCallback(
    async ({
      email,
      password,
      confirmPassword,
      username,
      fullName,
    }: SignUpPayload) => {
      setLoading(true);
      setError(null);

      try {
        const signUpResult = validate(signUpSchema, { email, password, confirmPassword, username, fullName });
        if (!signUpResult.success) {
          const fieldNameMap: Record<string, AuthError["field"]> = {
            username: "username",
            fullName: "full_name",
            email: "email",
            password: "password",
            confirmPassword: "confirm_password",
          };
          const [key, message] = Object.entries(signUpResult.errors)[0];
          const field = fieldNameMap[key] ?? "general";
          setError({ message, field });
          setLoading(false);
          return;
        }

        // #62: the same question the indicator asks, asked once more at submission so a name taken
        // while the form was open is caught before an auth user is created for it.
        const { data: available, error: lookupError } = await supabase.rpc(
          "username_available",
          { _username: username.trim().toLowerCase() }
        );

        if (lookupError || typeof available !== "boolean") {
          setError({
            message: "Unable to verify username. Please try again.",
            field: "username",
          });
          setLoading(false);
          return;
        }

        if (!available) {
          setUsernameStatus("taken");
          setError({
            message:
              "This username was just taken. Please choose another one.",
            field: "username",
          });
          setLoading(false);
          return;
        }

        const { data: authData, error: signUpError } =
          await supabase.auth.signUp({
            email: email.trim().toLowerCase(),
            password,
            options: {
              data: {
                username: username.trim().toLowerCase(),
                full_name: fullName.trim(),
              },
            },
          });

        if (signUpError) {
          let friendlyMessage = signUpError.message;
          let field: AuthError["field"] = "general";
          if (signUpError.message.includes("already registered")) {
            friendlyMessage =
              "An account with this email already exists. Try signing in instead.";
          } else if (
            // #62: a name taken between the check and the insert loses the race on the unique index.
            // The constraint is on `username`, so the name in the error is what makes this the
            // username's failure rather than the email's - both are 23505 on the same insert.
            (signUpError.code === "23505" || /duplicate key/i.test(signUpError.message)) &&
            /username/i.test(signUpError.message)
          ) {
            friendlyMessage =
              "This username was just taken. Please choose another one.";
            field = "username";
          }

          setError({ message: friendlyMessage, field });
          setLoading(false);
          return;
        }

        if (!authData.user) {
          setError({
            message: "Registration failed. No user was returned.",
            field: "general",
          });
          setLoading(false);
          return;
        }

        // Use the account ID returned by Auth, not the browser's last signup. A
        // deliberately obfuscated duplicate-signup response has no identities.
        if (authData.user.identities?.length !== 0) {
          rememberSignupUsername(authData.user.id, username);
        }

        // ── No profile write here (#42) ──
        // on_auth_user_created (supabase/migrations/20261211220000_codify_handle_new_user_trigger.sql)
        // inserts the profiles row inside the same transaction as the auth.users insert, from the
        // username and full_name in the metadata above, with is_public false. Writing the row from
        // the client as well was the duplicate #42 removed: with email confirmation on there is no
        // session yet, so the update ran unauthenticated, RLS denied it, and a successful signup
        // reported "Account created but profile setup failed".
        if (authData.session) {
          // ── Same ?next= redirect logic for sign-up (#29: same gate) ──
          const params = new URLSearchParams(window.location.search);
          const redirectTo = safeNextPath(params.get("next"));

          router.push(redirectTo);
          router.refresh();
        } else {
          setLoading(false);
          return { confirmEmail: true };
        }
      } catch (err) {
        console.error("Sign up error:", err);
        setError({
          message: "An unexpected error occurred. Please try again.",
          field: "general",
        });
      } finally {
        setLoading(false);
      }
    },
    [supabase, router]
  );

  // ─── SIGN OUT ───────────────────────────────────────────────
  const signOut = useCallback(async () => {
    setLoading(true);
    await supabase.auth.signOut();
    // #47: sign-out is a session-gone redirect like the others, so it keeps the locale and carries
    // the page the user was on, the same way the dashboard's sign-out already does.
    router.push(
      loginHref(
        currentPathWithSearch(pathname, typeof window === "undefined" ? "" : window.location.search)
      )
    );
    router.refresh();
    setLoading(false);
  }, [supabase, router, pathname]);

  return {
    signIn,
    signUp,
    signOut,
    loading,
    error,
    clearError,
    usernameStatus,
    usernameSuggestions,
    checkUsername,
    selectSuggestion,
    resetUsernameCheck,
  };
}