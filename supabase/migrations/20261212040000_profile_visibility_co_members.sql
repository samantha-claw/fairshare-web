-- [DB] #95: a group co-member can see your profile. Nobody else new can.
--
-- The symptom: two people who share a group but are not friends each see "User Not Found" for the
-- other. `profiles.is_public` defaults to false, the client write that used to set it true is gone
-- (#42), and since #17 dropped `profiles_read_all_authenticated` the only SELECT policies left are
-- own row, `is_public = true`, and accepted friendship. Co-membership is not among them.
--
-- The fix is not to default `is_public = true`: that publishes every profile to every signed-in
-- user, which is the constraint the owner set on this issue and on #96. Instead one more permissive
-- SELECT policy is added, scoped to people who share a group, and `is_public` keeps its default.
--
-- Who counts as sharing a group is RFC #2's participant set (docs/DECISIONS.md), applied on both
-- sides: membership rows, payers, and split owners. `expenses.created_by` is deliberately NOT a
-- source, although it looks like one: RFC #2 does not name it, in practice a creator is already a
-- member or a payer, and there is no index on that column - so including it would widen a permissive
-- policy past the rule it cites and add a scan for nobody. Two consequences worth naming:
--
--   * Membership rows are read with no status filter. Today leaving a group deletes the row, so the
--     set is current members; when #15 adds `group_members.left_at`, the same predicate keeps
--     departed members visible without another migration, which is what RFC #2 asks for.
--   * A person who never joined but paid or was allocated a share stays visible, which is the case
--     RFC #2 names: a non-member payer still appears in that group's history.
--
-- Why the predicate is a SECURITY DEFINER function rather than inline in the policy: an inline
-- subquery against group_members and expenses would be evaluated as the caller, so those tables' own
-- RLS would apply and the answer would depend on policies that are not about this question. The
-- function reads those tables as the owner, returns ids and nothing else, and is pinned and revoked
-- like every other function in public (#13, #18).
--
-- Cost, measured rather than assumed: the predicate is a set-returning function whose result is
-- uncorrelated with the row being filtered, so the planner evaluates it once per statement as a
-- hashed SubPlan (loops=1 in EXPLAIN) instead of once per row. The first shape tried here was a
-- boolean `shares_group_with(id)` in the policy expression; on a restore of Dev it cost 45.7 ms for
-- a `count(*)` over 25 profiles against 2.4 ms with no group policy at all, because it ran once per
-- row. The set-returning shape costs 7.0 ms on the same query, and that number does not grow with
-- the number of profiles. The shape is linear in the caller's groups rather than in the whole table:
-- each branch joins `mine` before it fans out, so it can use the indexes on the group column of
-- group_members, expenses and expense_splits. If it ever does matter, RFC #2's balance-participant
-- view is the natural place to materialise the set; this migration does not add that structure.
--
-- Column exposure, checked rather than assumed: `profiles` has no email, phone or credential column
-- (id, username, display_name, avatar_url, created_at, updated_at, is_public, bio, full_name), so
-- widening the rows cannot widen the fields. The test asserts that column list exactly, so a future
-- column has to pass a deliberate decision before it inherits this policy.

CREATE OR REPLACE FUNCTION public.profile_ids_sharing_group_with_me()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
  WITH mine AS (
    SELECT gm.group_id
      FROM public.group_members gm
     WHERE gm.user_id = auth.uid()
    UNION
    SELECT e.group_id
      FROM public.expenses e
     WHERE e.paid_by = auth.uid()
    UNION
    SELECT e.group_id
      FROM public.expense_splits s
      JOIN public.expenses e ON e.id = s.expense_id
     WHERE s.user_id = auth.uid()
  )
  -- Each branch joins `mine` before it fans out, so the planner can drive it from the index on the
  -- group column of each table instead of reading the whole table and filtering afterwards.
  SELECT gm.user_id
    FROM public.group_members gm
    JOIN mine m ON m.group_id = gm.group_id
  UNION
  SELECT e.paid_by
    FROM public.expenses e
    JOIN mine m ON m.group_id = e.group_id
  UNION
  SELECT s.user_id
    FROM public.expense_splits s
    JOIN public.expenses e ON e.id = s.expense_id
    JOIN mine m ON m.group_id = e.group_id;
$function$;

-- It answers one question for the policy, it is not an RPC.
REVOKE EXECUTE ON FUNCTION public.profile_ids_sharing_group_with_me() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.profile_ids_sharing_group_with_me() FROM anon;
GRANT EXECUTE ON FUNCTION public.profile_ids_sharing_group_with_me() TO authenticated;

-- A separate permissive policy rather than a rewrite of profiles_select_contextual: policies OR
-- together, so the friendship and is_public clauses stay exactly as they were reviewed in #17, and
-- this one can be dropped on its own if the participant rule ever changes.
DROP POLICY IF EXISTS profiles_select_group_participants ON public.profiles;
CREATE POLICY profiles_select_group_participants ON public.profiles
  FOR SELECT TO authenticated
  USING (profiles.id IN (SELECT public.profile_ids_sharing_group_with_me()));

-- Guard: what this migration exists for, asserted at this point in the chain.
DO $$
DECLARE
  v_pin      text;
  v_public   boolean;
  v_anon     boolean;
  v_auth     boolean;
  v_policy   boolean;
  v_returns  oid;
BEGIN
  SELECT array_to_string(p.proconfig, ','), p.prorettype INTO v_pin, v_returns
  FROM pg_proc p WHERE p.oid = 'public.profile_ids_sharing_group_with_me()'::regprocedure;

  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'profile_ids_sharing_group_with_me() must pin search_path to (public, pg_temp), found: %',
      coalesce(v_pin, 'none');
  END IF;

  IF v_returns IS DISTINCT FROM 'uuid'::regtype THEN
    RAISE EXCEPTION 'profile_ids_sharing_group_with_me() must return uuid, found %', v_returns::regtype;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.profile_ids_sharing_group_with_me()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;
  IF v_public THEN
    RAISE EXCEPTION 'PUBLIC still holds EXECUTE on profile_ids_sharing_group_with_me()';
  END IF;

  v_anon := has_function_privilege('anon', 'public.profile_ids_sharing_group_with_me()', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.profile_ids_sharing_group_with_me()', 'EXECUTE');
  IF v_anon THEN
    RAISE EXCEPTION 'anon holds EXECUTE on profile_ids_sharing_group_with_me()';
  END IF;
  IF NOT v_auth THEN
    RAISE EXCEPTION 'authenticated cannot execute profile_ids_sharing_group_with_me(), so the policy cannot evaluate';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'profiles'
       AND policyname = 'profiles_select_group_participants' AND cmd = 'SELECT'
  ) INTO v_policy;
  IF NOT v_policy THEN
    RAISE EXCEPTION 'profiles_select_group_participants is not a SELECT policy on public.profiles';
  END IF;
END $$;
