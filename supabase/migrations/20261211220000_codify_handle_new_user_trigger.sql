-- [DB] #96: codify on_auth_user_created, the trigger live Dev has and the repo does not.
--
-- The drift, measured on live Dev rather than inferred:
--
--   * auth.users carries AFTER INSERT FOR EACH ROW on_auth_user_created -> public.handle_new_user().
--     The baseline defines handle_new_user() but never creates that trigger, so it exists only on Dev.
--   * Dev's handle_new_user() pins search_path to 'public' alone, which #18 named as unsafe: pg_temp is
--     searched before public for relations unless pg_temp is named, so a caller's temporary table
--     named profiles is resolved ahead of the real one inside a function that runs as its owner.
--   * Dev's function has a null ACL, which is the built-in default: PUBLIC holds EXECUTE on it.
--
-- Both of those are fixed here, not just the missing trigger. Adding the trigger alone would ship the
-- two holes above into the repo and then into every fresh stack, which is the opposite of what #18
-- and #13 were for.
--
-- Behaviour is Dev's, with four changes only:
--
--   1. search_path is 'public', pg_temp (the #18 form).
--   2. EXECUTE is revoked from PUBLIC, anon and authenticated. It is an auth trigger, not an RPC; the
--      only legitimate caller is the auth insert, which runs as the table owner.
--   3. It is idempotent and collision-safe. profiles.username is UNIQUE, plus a case-insensitive
--      unique index on lower(username), so Dev's version fails the whole auth insert when two users
--      share a metadata username or an email prefix - the signup errors out rather than the profile.
--      ON CONFLICT (id) DO NOTHING covers a retried insert; a taken username gets a suffix derived
--      from the id; a unique violation that still gets through falls back to the id alone.
--      Every value it writes also stays inside username_length's 3..30, by construction rather than
--      by catching check_violation: the base is clamped to 30, a base under 3 is padded, the
--      suffixed form is 23+1+6=30, and the fallback is cut to 30. That matters because a
--      check_violation here aborts the auth insert itself, which is the failure this removes.
--   4. is_public is written explicitly as false rather than relying on the column default, so a future
--      change to that default cannot quietly make new profiles globally visible.
--
-- Two null cases Dev leaves to chance are closed the same way: no metadata username and no email
-- falls back to 'user' instead of failing the NOT NULL on username, and a missing display name falls
-- back to the username instead of NULL.
--
-- The app keeps working through the transition: app/[locale]/auth/callback/route.ts already assigns a
-- username to a profile row that already exists (it updates where username is null, retrying on a
-- unique violation), so it does not care whether the row came from the trigger or from its own insert.
-- Removing the now-redundant app-side insert (#42) is a separate change in app code, after this lands.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_username text;
  v_full_name text;
  v_display  text;
BEGIN
  v_username := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'username'), ''),
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    'user'
  );

  -- profiles.username carries CHECK (char_length(username) BETWEEN 3 AND 30), and the handler below
  -- only catches unique_violation. So every value this function can write is kept inside that range
  -- here: a check_violation would abort the INSERT INTO auth.users that fired this trigger, turning
  -- a long or short name into a failed signup.
  v_username := left(v_username, 30);
  IF char_length(v_username) < 3 THEN
    v_username := rpad(v_username, 3, '_');
  END IF;

  v_full_name := COALESCE(new.raw_user_meta_data->>'full_name', '');
  v_display := COALESCE(
    new.raw_user_meta_data->>'full_name',
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    v_username
  );

  -- profiles.username is unique, case-insensitively as well. A taken name gets a suffix from the id,
  -- which is stable for this user and cannot collide with another user's. 23 + 1 + 6 = 30, so the
  -- suffixed value is inside the CHECK as well.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_username)) THEN
    v_username := left(v_username, 23) || '_' || substr(replace(new.id::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.profiles (id, username, full_name, display_name, is_public)
  VALUES (new.id, v_username, v_full_name, v_display, false)
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
EXCEPTION
  WHEN unique_violation THEN
    -- A signup must never fail because of a profile row. The id is unique by construction; the name
    -- is cut to the CHECK's upper bound, so this safety net cannot itself raise check_violation.
    INSERT INTO public.profiles (id, username, full_name, display_name, is_public)
    VALUES (
      new.id,
      left('user_' || replace(new.id::text, '-', ''), 30),
      v_full_name,
      v_display,
      false
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN new;
END;
$function$;

-- It is a trigger function, not an RPC. PUBLIC holds EXECUTE on a function whose ACL is null, which is
-- how Dev's copy is today; #13's rule is that nothing in public is callable unless it is meant to be.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;

-- The trigger itself. DROP then CREATE because CREATE TRIGGER has no IF NOT EXISTS, and this has to
-- land on Dev, where the trigger already exists, as well as on a fresh stack, where it does not.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Guard: the three properties this migration exists for, asserted at this point in the chain.
DO $$
DECLARE
  v_pin    text;
  v_public boolean;
  v_anon   boolean;
  v_auth   boolean;
  v_trg    boolean;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure;

  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'handle_new_user() must pin search_path to (public, pg_temp), found: %',
      coalesce(v_pin, 'none');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.handle_new_user()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;

  IF v_public THEN
    RAISE EXCEPTION 'PUBLIC still holds EXECUTE on handle_new_user()';
  END IF;

  v_anon := has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE');
  IF v_anon OR v_auth THEN
    RAISE EXCEPTION 'a client role still holds EXECUTE on handle_new_user() (anon=%, authenticated=%)',
      v_anon, v_auth;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'auth' AND c.relname = 'users'
      AND t.tgname = 'on_auth_user_created' AND NOT t.tgisinternal
  ) INTO v_trg;

  IF NOT v_trg THEN
    RAISE EXCEPTION 'on_auth_user_created is not attached to auth.users';
  END IF;
END $$;
