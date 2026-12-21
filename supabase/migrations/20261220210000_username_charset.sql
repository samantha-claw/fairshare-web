-- [DB] #382: one definition of the username alphabet, in the database as well as in the app.
--
-- THE PROBLEM. #373/#381 made the app's alphabet a single string in `lib/username-availability.ts`.
-- The database kept its own copy: `public.username_available(text)` refuses anything that fails
-- `!~ '^[a-z0-9_]{3,30}$'`, written out inside that function and nowhere else. Two copies that agree
-- today are two copies that can stop agreeing, and the failure is quiet rather than loud: widen the
-- alphabet in TypeScript - add `.` or `-` - and the availability check starts answering `false` for a
-- name the form accepts. The form reads `false` as "taken", so a person is told a name is unavailable
-- when the real cause is that the database's copy of the rule is older. The other half is that
-- `profiles` carries only `username_length` (3 to 30) and no charset rule at all, so nothing in the
-- database refuses `Khaled` or `kha-led` if it arrives by a path that does not call the RPC.
--
-- THE SHAPE. One immutable function, `public.username_charset_ok(text)`, holds the alphabet, and
-- `public.username_available(text)` reads it instead of carrying its own literal. A future alphabet
-- change is one edit in one place whose name says what it is.
--
-- WHY THE COLUMN ITSELF IS NOT CONSTRAINED HERE, WHICH IS THE HALF OF #382 THIS MIGRATION LEAVES
-- OPEN. The obvious companion - a CHECK on `profiles.username` carrying the same alphabet - turns out
-- to be a product decision rather than a drift fix, and the evidence is in the repo's own suites.
-- Three files insert mixed-case names on purpose: `username_available.sql` builds a `Taken_Name` row
-- and then asserts that `TAKEN_name` collides with it on `lower(username)`, and
-- `handle_new_user.sql` and `backfill_missing_profiles.sql` insert names the app would never send.
-- So the database permits mixed case today, and a charset CHECK would refuse rows the schema allows
-- and turn that case-insensitivity assertion into a 23514 instead of a unique violation. Whether
-- usernames become lower-case-only in the database - which would mean rewriting those suites and
-- accepting that a future OAuth or import path with a capital letter is refused at the column - is
-- the owner's call, not a p3 cleanup. It is asked on #382 with this evidence; nothing here forecloses
-- it, and adding the constraint later is one more migration against the same function.
--
-- WHAT THIS DOES NOT DO. It does not change the length rule (`username_length` stays and still owns
-- 3 to 30), it does not change a single outcome of the RPC - the length test stays beside the
-- function, so this moves where the rule is written rather than what it accepts - and it does not
-- touch TypeScript or Production.
--
-- GRANTS. The function reads no table and is not a security definer. It is granted to the roles that
-- call the RPC's path so that a future constraint, if the owner asks for one, does not arrive with a
-- permission hole for `authenticated`.

CREATE OR REPLACE FUNCTION public.username_charset_ok(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_value ~ '^[a-z0-9_]+$';
$function$;

COMMENT ON FUNCTION public.username_charset_ok(text) IS
  '#382: the username alphabet, in one place. public.username_available() reads it; a column-level rule, if the owner asks for one, would use the same function. The app keeps its own copy in lib/username-availability.ts (USERNAME_CHARSET_CLASS) - a change to either side needs the other, and tests/username-alphabet-sql-parity.test.ts fails until both agree.';

REVOKE ALL ON FUNCTION public.username_charset_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.username_charset_ok(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.username_charset_ok(text) TO service_role;

-- The RPC keeps its signature, its SECURITY DEFINER and its search_path. Only the source of the rule
-- changes: the alphabet comes from the function, the length bound stays here where it was, and the
-- three refusals happen in the same order of effect as before.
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

  IF public.username_charset_ok(v_name) IS NOT TRUE
     OR char_length(v_name) < 3
     OR char_length(v_name) > 30 THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE lower(p.username) = v_name
  );
END;
$function$;

-- CREATE OR REPLACE keeps the existing ACL, but the grant matrix is the kind of thing that should be
-- read in the file that owns the function rather than inferred from what was there before.
REVOKE ALL ON FUNCTION public.username_available(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.username_available(text) FROM anon;
REVOKE ALL ON FUNCTION public.username_available(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO anon;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO authenticated;
