-- [DB] #62: a username availability check that answers before there is a session.
--
-- THE PROBLEM. The register page asks whether a username is free by querying `public.profiles`
-- directly, twice: once on a 500 ms debounce for the live indicator and once inside `signUp` before
-- `auth.signUp` is called. Every policy on `profiles` is `TO authenticated` and there is no `anon`
-- policy, so RLS returns zero rows rather than an error, `maybeSingle()` returns null, and every name
-- reads as available - taken or not. The only thing that actually enforces uniqueness is
-- `profiles_username_ci_idx`, and when it fires the user sees the database's own message.
--
-- THE FIX. `public.username_available(text)`: SECURITY DEFINER, one boolean, callable by `anon`,
-- answering exactly the question the unique index will answer.
--
-- THREE THINGS THAT DECIDE THE BODY.
--
-- 1. Case. `profiles_username_ci_idx` is unique on `lower(username)`, so 'Foo' and 'foo' collide.
--    The function compares on `lower()` for that reason: a case-sensitive check would call a name
--    free and then the insert would fail, which is the bug this issue is about, one layer down.
-- 2. Format. `profiles` carries `username_length` (3..30 characters), and the app's own rule is
--    letters, digits and underscore. So the input is trimmed and lowercased and must match
--    `^[a-z0-9_]{3,30}$`; anything else returns false rather than raising. False here means "not
--    available", which covers both taken and malformed - the caller is expected to validate the
--    format itself so the user gets a sentence that distinguishes the two, and this function does
--    not pretend to.
-- 3. Deleted accounts. `delete_my_account()` rewrites a departing account's username to
--    `deleted_user_<id prefix>`, so the old name is genuinely free afterwards and the anonymised one
--    is genuinely taken. Both fall out of the same row test, and nothing here special-cases
--    `deleted_at`: the unique index does not, so the answer must not either.
--
-- WHAT IT DELIBERATELY DOES NOT DO. It returns no row, no id, no profile field, and no count - a
-- boolean about one name the caller already typed. It cannot be used to list users or to learn
-- anything about a profile beyond whether one name is free. Every other SECURITY DEFINER function in
-- this schema is closed to `anon` by the grant matrix; this one is opened on purpose, and that is the
-- reason, written here so a later reviewer does not close it without knowing.
--
-- `check_username_available(text)` is dropped. It was the earlier attempt: SECURITY DEFINER, zero
-- call sites, and case-sensitive, so it disagreed with the index it was supposed to predict. Keeping
-- both would leave two availability paths, which is what this issue is trying to end.

CREATE OR REPLACE FUNCTION public.username_available(_username text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_name text;
BEGIN
  IF _username IS NULL THEN
    RETURN false;
  END IF;

  v_name := lower(btrim(_username));

  IF v_name !~ '^[a-z0-9_]{3,30}$' THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE lower(p.username) = v_name
  );
END;
$function$;

-- Deliberate: `anon` may execute this, and nothing else on this table. The grant matrix closes every
-- other SECURITY DEFINER function to `anon`; this one exists to be called before a session exists.
REVOKE ALL ON FUNCTION public.username_available(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO anon, authenticated;

-- The superseded function goes last, so there is no moment in the file where neither exists.
DROP FUNCTION IF EXISTS public.check_username_available(text);
