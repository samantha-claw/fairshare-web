-- [DB] Behavioural tests for #95: co-members see each other, nobody else new does.
--
-- Every read assertion runs as a real role with a real JWT claim, and the file runs inside one
-- transaction that rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/profile_visibility.sql
--
-- What it pins down:
--
--   * a co-member who is not a friend and is not public is visible;
--   * a person who is not and never was a member but owns a share in that group is visible;
--   * a person who is not a member but paid for an expense in that group is visible;
--   * a user with no group in common is still hidden, which is the half of this that must not regress;
--   * own row, public profile and accepted friend keep working;
--   * anon reads nothing and cannot execute the helper;
--   * the profiles column list is exactly the nine known columns, so a new column cannot inherit
--     this policy by accident.
--
-- Counts are taken over the fixture ids only, so the file gives the same answer on a fresh stack and
-- on a restored copy of Dev, where other profiles exist.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1000000-0000-4000-8000-000000000001'),
  ('u2', 'a1000000-0000-4000-8000-000000000002'),
  ('u3', 'a1000000-0000-4000-8000-000000000003'),
  ('u4', 'a1000000-0000-4000-8000-000000000004'),
  ('u5', 'a1000000-0000-4000-8000-000000000005'),
  ('u6', 'a1000000-0000-4000-8000-000000000006'),
  ('u7', 'a1000000-0000-4000-8000-000000000007'),
  ('g',  'b1000000-0000-4000-8000-000000000001'),
  ('e1', 'c1000000-0000-4000-8000-000000000001'),
  ('e2', 'c1000000-0000-4000-8000-000000000002'),
  ('f1', 'd1000000-0000-4000-8000-000000000001');

-- The assertions read these ids while running as other roles.
GRANT SELECT ON t_ids TO authenticated;

-- Clean slate: fixed ids, so a re-run must not inherit anything.
DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
-- public.balances is retired (#58): it is archived as balances_archive and nothing writes it.
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.friendships WHERE id = (SELECT v FROM t_ids WHERE k='f1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

-- The trigger creates the profile rows from these inserts (#96), which is what production does.
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'pv_u1@example.test', '{"username":"pv_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'pv_u2@example.test', '{"username":"pv_user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'pv_u3@example.test', '{"username":"pv_user_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'pv_u4@example.test', '{"username":"pv_user_four"}'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'pv_u5@example.test', '{"username":"pv_user_five"}'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'pv_u6@example.test', '{"username":"pv_user_six"}'),
       ((SELECT v FROM t_ids WHERE k='u7'), 'pv_u7@example.test', '{"username":"pv_user_seven"}');

-- Everyone is private except u5, which is the public-profile control.
UPDATE public.profiles SET is_public = true WHERE id = (SELECT v FROM t_ids WHERE k='u5');

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Visibility group', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP', 'e1000000-0000-4000-8000-000000000001');

-- u1 owns the group, u2 is a plain member. u3 is in nothing. u4 never joined. u7 never joined.
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

-- u1 paid an expense split between u1 and u4: u4 is a participant with no membership row, which is
-- the departed / never-joined case RFC #2 covers.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g'), 'Dinner', 100, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'));

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u4'), 50);

-- u7 paid for an expense in the group but is not a member and owns no split: payer-only participant.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g'), 'Taxi', 100, 'EGP',
        (SELECT v FROM t_ids WHERE k='u7'), (SELECT v FROM t_ids WHERE k='u7'));

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 100);

-- u6 is an accepted friend of u1 and shares no group: the friendship clause must keep working.
INSERT INTO public.friendships (id, requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='f1'), (SELECT v FROM t_ids WHERE k='u1'),
        (SELECT v FROM t_ids WHERE k='u6'), 'accepted');

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Runs a SELECT count over the fixture ids as the given user. Returns NULL when the role cannot read
-- the table at all.
CREATE FUNCTION pg_temp.visible_as(uid uuid) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  n integer;
  v_prev_role text := current_setting('role');
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
  PERFORM set_config('role', v_prev_role, true);
  RETURN n;
END $$;

-- #13 removed PUBLIC's default EXECUTE on functions created by the migration role, so the helpers
-- need their own grant for the role that calls them.
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.visible_as(uuid) TO authenticated;

-- 1. Catalogue: the policy and its helper are the ones this migration is supposed to leave ---------
DO $$
DECLARE
  v_pin    text;
  v_public boolean;
  v_trg    boolean;
  v_cols   text;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.profile_ids_sharing_group_with_me()'::regprocedure;
  PERFORM pg_temp.check(v_pin = 'search_path=public, pg_temp',
    format('profile_ids_sharing_group_with_me() pins search_path to (public, pg_temp), found %s', coalesce(v_pin, 'none')));

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.profile_ids_sharing_group_with_me()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;
  PERFORM pg_temp.check(NOT v_public, 'PUBLIC holds no EXECUTE on profile_ids_sharing_group_with_me()');
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.profile_ids_sharing_group_with_me()', 'EXECUTE'),
    'anon holds no EXECUTE on profile_ids_sharing_group_with_me()');
  PERFORM pg_temp.check(has_function_privilege('authenticated', 'public.profile_ids_sharing_group_with_me()', 'EXECUTE'),
    'authenticated can execute profile_ids_sharing_group_with_me(), which the policy needs');

  PERFORM pg_temp.check(
    (SELECT prorettype = 'uuid'::regtype AND proretset
       FROM pg_proc WHERE oid = 'public.profile_ids_sharing_group_with_me()'::regprocedure),
    'profile_ids_sharing_group_with_me() returns a set of uuids and nothing else');

  SELECT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles'
      AND policyname='profiles_select_group_participants' AND cmd='SELECT'
  ) INTO v_trg;
  PERFORM pg_temp.check(v_trg, 'profiles_select_group_participants is a SELECT policy on public.profiles');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles'
                 AND policyname='profiles_read_all_authenticated'),
    'the blanket profiles read is still gone (#17)');

  -- Column exposure is checked, not assumed: the policy widens rows, so the column list is what
  -- decides whether anything private can be read through it.
  SELECT string_agg(column_name, ',' ORDER BY column_name) INTO v_cols
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='profiles';
  -- `deleted_at` joins the list with #124: an account deletion keeps the profile row so the ledger keeps
  -- its owner, and this column is the fact a UI can render from. It reveals only that the account was
  -- deleted, which the placeholder display name already shows, so it belongs in the exposed set - and
  -- listing it here is what stops the next column from arriving unexamined.
  PERFORM pg_temp.check(
    v_cols = 'avatar_url,bio,created_at,deleted_at,display_name,full_name,id,is_public,updated_at,username',
    format('profiles carries exactly the ten public columns, found: %s', v_cols));
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name='profiles'
                   AND column_name ~* '(email|phone|password|secret|token|hash)'),
    'profiles carries no email, phone or credential column');
END $$;

-- 2. What a co-member sees -------------------------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  u6 uuid := (SELECT v FROM t_ids WHERE k='u6');
  u7 uuid := (SELECT v FROM t_ids WHERE k='u7');
  n integer;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO n FROM public.profiles WHERE id = u2;
  PERFORM pg_temp.check(n = 1, 'a co-member who is not a friend and not public is visible');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u4;
  PERFORM pg_temp.check(n = 1, 'a person who owns a share in my group but never joined is visible');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u7;
  PERFORM pg_temp.check(n = 1, 'a person who paid in my group but never joined is visible');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u3;
  PERFORM pg_temp.check(n = 0, 'a user with no group in common is still hidden');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u1;
  PERFORM pg_temp.check(n = 1, 'own profile is still readable');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u5;
  PERFORM pg_temp.check(n = 1, 'a public profile is still readable');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u6;
  PERFORM pg_temp.check(n = 1, 'an accepted friend is still readable');

  PERFORM pg_temp.check(pg_temp.visible_as(u1) = 6,
    format('u1 sees six of the seven fixtures (all but the unrelated one), found %s', pg_temp.visible_as(u1)));
END $$;

-- 3. The view from the other side, and from outside ---------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  n integer;
  v_anon_refused boolean := false;
BEGIN
  -- The participant who never joined sees the members of that group, because the predicate is
  -- symmetric: they share a group.
  -- u4 shares the group through a split, so u4 sees the owner, the member, the payer, their own row
  -- and the one public profile - five of the seven, and not the friend or the unrelated user.
  PERFORM pg_temp.check(pg_temp.visible_as(u4) = 5,
    format('the non-member participant sees that group, their own row and the public profile, found %s', pg_temp.visible_as(u4)));

  -- A user with nothing in common sees their own row and the one public profile, and nothing else:
  -- no co-member, no participant, no friend.
  PERFORM pg_temp.check(pg_temp.visible_as(u3) = 2,
    format('an unrelated user sees only their own row and the public profile, found %s', pg_temp.visible_as(u3)));

  -- anon is refused outright rather than shown zero rows: it holds no SELECT grant on profiles
  -- (#14), so RLS is never even consulted. Either way it reads nothing, and the helper is not
  -- callable by it.
  PERFORM set_config('role', 'anon', true);
  BEGIN
    SELECT count(*) INTO n FROM public.profiles;
    v_anon_refused := false;
  EXCEPTION WHEN insufficient_privilege THEN
    v_anon_refused := true;
  END;
  PERFORM set_config('role', 'postgres', true);

  PERFORM pg_temp.check(v_anon_refused, 'anon is refused on public.profiles');
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.profile_ids_sharing_group_with_me()', 'EXECUTE'),
    'anon cannot execute profile_ids_sharing_group_with_me()');
END $$;

ROLLBACK;
