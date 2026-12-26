-- [DB] #18 + #89: every SECURITY DEFINER function in public pins search_path with pg_temp last.
--
-- Two issues, one change, because they are the same defect in two states:
--
--   #18  eleven functions had no search_path at all, so the name that resolved inside them depended
--        entirely on the caller's session.
--   #89  nineteen more pinned 'public' alone. That looks fixed and is not: PostgreSQL searches the
--        session's temporary schema FIRST for relations unless pg_temp is named in the path, so a
--        caller-created temporary table called groups, expenses or notifications is still found
--        before the real one inside a function that runs as its owner.
--
-- The safe form is trusted schemas first, pg_temp last:
--
--   SET search_path TO 'public', pg_temp
--
-- This is what #10, #11, #12 and #28 already did for the functions they recreated, and #88 proved
-- behaviourally for two of them: with the pin written as 'public' alone a temporary table named
-- groups comes back out of get_dashboard_data as the caller's group, and with pg_temp last it does
-- not. supabase/tests/search_path_pin.sql carries the same demonstration for one of the functions
-- changed here.
--
-- SCOPE, measured on main b470c51 (the #28 merge) rather than taken from the issues, which were both
-- written before #28 existed: public holds 45 SECURITY DEFINER functions - 11 unpinned, 19 pinned to
-- 'public' alone, 8 pinned to '' (the safest form), 1 pinned to pg_catalog, and 6 already on
-- 'public', pg_temp' from #10/#11/#12/#28. The 30 in the first two groups change here; the other 15
-- are already in a safe form and are left untouched.
--
-- RESOLUTION CHECK: every one of the 30 was read for references a pinned path could break. The only
-- cross-schema references are to auth., all schema-qualified, and there is no unqualified uid()
-- anywhere in them, so pinning to 'public', pg_temp cannot change how a legitimate call resolves.
-- Eleven of the 30 do read relations unqualified - add_creator_to_group_members,
-- get_group_preview_with_token, is_group_member, join_group_securely, reset_group_invite_token and
-- the five trg_notify_* triggers - and those are exactly the ones a temporary table could have
-- redirected.
--
-- The ALTERs are driven off the catalogue rather than a hand-written list, so a function that a
-- later migration creates in one of the two bad states is corrected by this migration on the next
-- apply instead of being missed. The rollback carries the explicit lists, because once this has run
-- the database no longer remembers which functions were which.

DO $$
DECLARE
  v_fn   record;
  v_done integer := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosecdef
      AND (p.proconfig IS NULL OR p.proconfig = ARRAY['search_path=public'])
    ORDER BY 1
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %L, pg_temp', v_fn.sig, 'public');
    v_done := v_done + 1;
  END LOOP;

  IF v_done = 0 THEN
    RAISE NOTICE 'no SECURITY DEFINER function needed a search_path pin; already at #18 + #89';
  ELSE
    RAISE NOTICE 'pinned search_path to (public, pg_temp) on % SECURITY DEFINER functions', v_done;
  END IF;
END
$$;

-- Guard: runs when this migration is applied, which on a fresh chain is before any later migration
-- exists. It therefore covers the functions that exist at this point in the chain and nothing after it -
-- a SECURITY DEFINER function added by a later migration is not visible here, and a `db push` that adds
-- only that later migration never runs this block at all. What covers later migrations is the post-chain
-- inventory in `supabase/tests/search_path_pin.sql:112-153`, which the Migrations job runs against the
-- final catalogue: it asserts the same two things (nothing unpinned or pinned to 'public' alone, and
-- nothing outside the three safe forms) over every SECURITY DEFINER function in public, whenever it was
-- created. An earlier version of this comment said a later migration "fails here rather than shipping",
-- which named the wrong mechanism: it fails in that test, not here.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text || ' (' ||
                    coalesce(array_to_string(p.proconfig, ','), 'no pin') || ')', ', ' ORDER BY 1)
    INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prokind = 'f'
    AND p.prosecdef
    AND (p.proconfig IS NULL OR p.proconfig = ARRAY['search_path=public']);

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'SECURITY DEFINER functions still without pg_temp last: %', v_bad;
  END IF;

  -- And nothing may sit in a form that is none of the three safe ones.
  SELECT string_agg(p.oid::regprocedure::text || ' -> ' ||
                    coalesce(array_to_string(p.proconfig, ','), 'NULL'), ', ' ORDER BY 1)
    INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prokind = 'f'
    AND p.prosecdef
    AND NOT (
      p.proconfig = ARRAY['search_path=public, pg_temp']
      OR p.proconfig = ARRAY['search_path=""']
      OR p.proconfig = ARRAY['search_path=pg_catalog']
    );

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'SECURITY DEFINER functions in an unrecognised search_path state: %', v_bad;
  END IF;
END
$$;
