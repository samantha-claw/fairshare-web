-- [DB] #105 Option B: an exact-username lookup that does not depend on `is_public`.
--
-- The problem: a new profile is created with `is_public = false` (#96, the owner's invariant) and the
-- only function the friend search calls filters `is_public = true`, so a person who signed up a
-- minute ago cannot be found by name by anyone. Nothing in the app writes `is_public`, so they never
-- become findable. Option A gives them a switch, and is Stage 3 ([UI]); Option B is this: make the
-- exact-name lookup work regardless of visibility, and leave prefix search exactly where it is.
--
-- Why this is not a disclosure regression: `send_friend_request(target_username)` already looks a
-- username up by exact name with no visibility filter and answers "user not found" when there is no
-- match, so the app already tells any signed-in user whether an exact username exists. This function
-- returns the same fact in a form the search box can render, with less information than the add path
-- leaks: four columns, one row, no email, no bio, no flags.
--
-- What keeps it narrow:
--   * exact match only - `lower(username) = lower(btrim(input))`, no LIKE, no prefix, no wildcards.
--     A `%` or `_` in the input is a literal character, not a pattern.
--   * one row at most. `profiles.username` is unique on `lower(username)`, so an exact match cannot
--     return two.
--   * minimal projection: id, username, display_name, avatar_url - the four fields a search result
--     renders. Nothing else is reachable through it.
--   * the caller must be signed in, `auth.uid()` is required rather than assumed.
--   * `SECURITY DEFINER` so it does not depend on the `profiles` RLS surface, pinned to
--     (public, pg_temp) per #18, EXECUTE revoked from PUBLIC and anon and granted to authenticated
--     only, per #13.
--   * it does not exclude anyone by visibility and it does not widen `profiles` SELECT. The read
--     policy from #95 is untouched, so browsing profiles is still co-member/friend/public only; this
--     function returns a name and an avatar for a name you already typed exactly.
--
-- Prefix search is deliberately left alone. `search_users_by_username` keeps its `is_public = true`
-- filter, because a prefix endpoint that ignores visibility is a username enumeration surface, which
-- is what #30, #31 and #62 are about; a rate limiter (#31) is the precondition for changing that.
--
-- Self is excluded, matching the existing search and the add path, so a user typing their own name
-- gets nothing.

CREATE OR REPLACE FUNCTION public.find_user_by_exact_username(_username text)
RETURNS TABLE(id uuid, username text, display_name text, avatar_url text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_lookup text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  -- btrim then lower, once, so the comparison is against a single normalised value.
  v_lookup := lower(btrim(coalesce(_username, '')));

  -- Nothing can match: usernames are 3 to 30 characters (username_length), and an empty input is not
  -- a lookup. Returning no rows rather than raising keeps a keystroke from being an error.
  IF v_lookup = '' OR char_length(v_lookup) > 30 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
    FROM public.profiles p
   WHERE lower(p.username) = v_lookup
     AND p.id <> auth.uid()
   LIMIT 1;
END;
$function$;

-- It is a lookup for the search box, not a directory: only signed-in users, and not through PUBLIC.
REVOKE EXECUTE ON FUNCTION public.find_user_by_exact_username(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.find_user_by_exact_username(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.find_user_by_exact_username(text) TO authenticated;

-- Guard: the properties this migration exists for, asserted at this point in the chain.
DO $$
DECLARE
  v_pin     text;
  v_public  boolean;
  v_anon    boolean;
  v_auth    boolean;
  v_result  text;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
    FROM pg_proc p WHERE p.oid = 'public.find_user_by_exact_username(text)'::regprocedure;

  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'find_user_by_exact_username() must pin search_path to (public, pg_temp), found: %',
      coalesce(v_pin, 'none');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.find_user_by_exact_username(text)'::regprocedure
       AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;
  IF v_public THEN
    RAISE EXCEPTION 'PUBLIC still holds EXECUTE on find_user_by_exact_username()';
  END IF;

  v_anon := has_function_privilege('anon', 'public.find_user_by_exact_username(text)', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.find_user_by_exact_username(text)', 'EXECUTE');
  IF v_anon THEN
    RAISE EXCEPTION 'anon holds EXECUTE on find_user_by_exact_username()';
  END IF;
  IF NOT v_auth THEN
    RAISE EXCEPTION 'authenticated cannot execute find_user_by_exact_username()';
  END IF;

  -- The projection is the other half of "narrow": four columns and nothing else.
  SELECT pg_get_function_result('public.find_user_by_exact_username(text)'::regprocedure) INTO v_result;
  IF v_result IS DISTINCT FROM 'TABLE(id uuid, username text, display_name text, avatar_url text)' THEN
    RAISE EXCEPTION 'find_user_by_exact_username() must return exactly (id, username, display_name, avatar_url), found: %',
      v_result;
  END IF;
END $$;
