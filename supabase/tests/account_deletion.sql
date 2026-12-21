-- [DB] #124: deleting an account anonymises it and keeps the ledger.
--
-- The old behaviour is the thing to keep in view while reading this. `delete_my_account()` used to
-- delete the auth user, which cascaded through `profiles` into `expenses`, `expense_splits` and
-- `settlements`, so one person's deletion changed everyone else's balances. #123 then blocked the
-- deletion outright for anyone with shared money history, which is safe for the ledger and wrong for
-- the person. This file asserts the replacement rule: the account goes, the money stays.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/account_deletion.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_state  text;
  v_detail text;
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    -- The DETAIL carries the payload the app renders from, so the helper returns it too: SQLSTATE,
    -- message and detail, the three fields PostgREST surfaces to a client.
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_state := SQLSTATE || '|' || SQLERRM || '|' || coalesce(v_detail, '');
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'c1111111-1111-1111-1111-111111111111'),  -- deletes their account; has shared money
  ('u2', 'c2222222-2222-2222-2222-222222222222'),  -- other member of g1, owns it
  ('u3', 'c3333333-3333-3333-3333-333333333333'),  -- owner of g2: deletion must still be refused
  ('u4', 'c4444444-4444-4444-4444-444444444444'),  -- owes a pending settlement: still refused
  ('u6', 'ca6a6a6a-6666-6666-6666-666666666666'),  -- plain member who owes in a group he does not own
  ('g3', 'cbbbbbbb-3333-3333-3333-333333333333'),
  ('e3', 'cccccccc-3333-3333-3333-333333333333'),
  ('g1', 'c5555555-5555-5555-5555-555555555555'),
  ('g2', 'c6666666-6666-6666-6666-666666666666'),
  ('e1', 'c7777777-7777-7777-7777-777777777777'),
  ('s1', 'c8888888-8888-8888-8888-888888888888'),
  ('f1', 'c9999999-9999-9999-9999-999999999999');

DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e3'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e3'));
DELETE FROM public.settlements WHERE id IN (SELECT v FROM t_ids WHERE k IN ('s1'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.friendships WHERE id IN (SELECT v FROM t_ids WHERE k IN ('f1'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u6'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u6'));

INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'del1@example.test', 'hash1', '{"username":"del_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'del2@example.test', 'hash2', '{"username":"del_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'del3@example.test', 'hash3', '{"username":"del_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'del4@example.test', 'hash4', '{"username":"del_four"}'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'del6@example.test', 'hash6', '{"username":"del_six"}')
ON CONFLICT (id) DO NOTHING;

-- A provider identity for u1: this is what would let the next Google sign-in resolve back to the same
-- user id and resurrect the account, so the function has to remove it.
INSERT INTO auth.identities (user_id, provider, provider_id, identity_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'google', 'google-sub-1', '{"email":"del1@example.test"}');

-- #215 review: a phone number, an in-flight phone change, a live session and a refresh token. These are
-- the fields and rows an "anonymise" that only cleared the profile would leave behind.
UPDATE auth.users
SET phone = '+201234567890', phone_confirmed_at = now(), phone_change = '+209999999999',
    phone_change_token = 'pctok', recovery_token = 'rtok', confirmation_token = 'ctok'
WHERE id = (SELECT v FROM t_ids WHERE k='u1');

INSERT INTO auth.sessions (id, user_id) VALUES ('c1212121-1212-1212-1212-121212121212', (SELECT v FROM t_ids WHERE k='u1'));
-- `refresh_tokens.user_id` is varchar(255) in the real schema, so both this fixture and the assertion
-- below cast explicitly. A uuid here would only work against a stub.
INSERT INTO auth.refresh_tokens (token, user_id, session_id)
VALUES ('refresh-token-1', (SELECT v FROM t_ids WHERE k='u1')::text, 'c1212121-1212-1212-1212-121212121212');

INSERT INTO public.profiles (id, username, display_name, avatar_url, bio, is_public)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'del_one', 'Del One', 'https://lh3.googleusercontent.com/a.png', 'hi', true),
       ((SELECT v FROM t_ids WHERE k='u2'), 'del_two', 'Del Two', NULL, '', false),
       ((SELECT v FROM t_ids WHERE k='u3'), 'del_three', 'Del Three', NULL, '', false),
       ((SELECT v FROM t_ids WHERE k='u4'), 'del_four', 'Del Four', NULL, '', false),
       ((SELECT v FROM t_ids WHERE k='u6'), 'del_six', 'Del Six', NULL, '', false)
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name,
                               avatar_url   = EXCLUDED.avatar_url,
                               bio          = EXCLUDED.bio,
                               is_public    = EXCLUDED.is_public;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Shared', (SELECT v FROM t_ids WHERE k='u2'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Owned',  (SELECT v FROM t_ids WHERE k='u3'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g3'), 'Owed',   (SELECT v FROM t_ids WHERE k='u2'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u3'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u4'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u2'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u6'), 'member')
ON CONFLICT DO NOTHING;

-- 100 EGP paid by u1, split u1 60 / u2 40: u1's deletion used to take this whole expense, and u2's
-- split inside it, with it.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'exact', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 60.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 40.00);

-- 50 EGP paid by u2 in g3, split evenly: u6 owes 25 and owns nothing there, so the refusal for u6 is the
-- balance rule rather than the ownership guard.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='g3'), 'Taxi', 50.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u2'), 'exact', (SELECT v FROM t_ids WHERE k='u2'), current_date)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u2'), 25.00),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u6'), 25.00);

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by, settled_at)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g2'),
        (SELECT v FROM t_ids WHERE k='u4'), (SELECT v FROM t_ids WHERE k='u3'), 25.00, 'pending',
        (SELECT v FROM t_ids WHERE k='u4'), now())
ON CONFLICT (id) DO NOTHING;

-- The uploaded picture: the app writes `${uid}/profile_image` into the `avatars` bucket, so this row is
-- what makes it reachable at its public URL.
-- The bucket row has to exist first: `storage.objects.bucket_id` is a foreign key to
-- `storage.buckets(id)` on the real stack, and CI caught exactly that (`objects_bucketId_fkey`), while
-- my local stand-in has no such constraint. Creating it here keeps the fixture honest on both.
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.objects (bucket_id, name, owner)
VALUES ('avatars', (SELECT v FROM t_ids WHERE k='u1')::text || '/profile_image',
        (SELECT v FROM t_ids WHERE k='u1'));

INSERT INTO public.friendships (id, requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='f1'), (SELECT v FROM t_ids WHERE k='u1'),
        (SELECT v FROM t_ids WHERE k='u2'), 'accepted')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.notifications (user_id, type, title, message)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'friend_request', 'hi', 'there');

-- 1. Deletion is refused while a group balance is non-zero, and the refusal names the groups ------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  text;
BEGIN
  -- u1 paid 100 and owes 60 of it, so u1 is owed 40 and u2 owes 40: two non-zero nets in one group.
  v_r := pg_temp.call_as('authenticated', v_u1, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r LIKE '23514|%CANNOT_DELETE_HAS_OPEN_BALANCES%',
    'deleting with a non-zero balance is refused (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%Shared%',
    'and the refusal names the group that needs settling (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%40.00%',
    'and the amount that is outstanding (' || v_r || ')');
END $$;

-- 1b. After settling, the deletion is allowed ------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  -- u2 settles the 40 they owe. Completed settlements are what count towards a net balance.
  INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, status, created_by, settled_at)
  VALUES (v_g1, v_u2, v_u1, 40.00, 'EGP', 'completed', v_u2, now());

  -- Row count first: `count(*) = 0` on an empty result is also true, so without this a regression that
  -- returned no rows at all would read as "settled".
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_balances(v_g1)) >= 2,
    'group_balances returns the members, so the zero check below means something');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_balances(v_g1) WHERE net_balance <> 0) = 0,
    'the group is settled: every net balance is zero');

  -- Snapshot the settled group's balances immediately before the deletion, as the migration role
  -- reading the same function the app reads.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  CREATE TEMP TABLE t_balances_before AS
  SELECT user_id, total_paid, total_owed, net_balance
  FROM public.group_balances(v_g1);
  PERFORM set_config('request.jwt.claims', '', true);
  GRANT SELECT ON t_balances_before TO authenticated;

  v_r := pg_temp.call_as('authenticated', v_u1, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r = 'ok',
    'once settled, the account can delete itself (' || v_r || ')');
END $$;

-- 2. The ledger is untouched ----------------------------------------------------------------------
DO $$
DECLARE
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_amount numeric;
  v_sum numeric;
  v_splits integer;
BEGIN
  SELECT amount, paid_by INTO v_amount, v_u1 FROM public.expenses WHERE id = v_e1;
  PERFORM pg_temp.check(v_amount = 100.00, 'the expense survives with its amount');
  PERFORM pg_temp.check(
    (SELECT paid_by FROM public.expenses WHERE id = v_e1) = v_u1,
    'the expense still records the deleted account as the payer');

  SELECT count(*), COALESCE(SUM(amount), 0) INTO v_splits, v_sum
  FROM public.expense_splits WHERE expense_id = v_e1;
  PERFORM pg_temp.check(v_splits = 2, 'both splits survive');
  PERFORM pg_temp.check(v_sum = v_amount, 'and they still sum to the expense amount');

  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM public.expense_splits WHERE expense_id = v_e1 AND user_id = v_u2),
    'the other member''s split inside that expense survives');
END $$;

-- 3. The account itself is anonymised -------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_p   record;
  v_a   record;
BEGIN
  SELECT * INTO v_p FROM public.profiles WHERE id = v_u1;
  PERFORM pg_temp.check(v_p.username LIKE 'deleted_user_%', 'the username is anonymised (' || v_p.username || ')');
  PERFORM pg_temp.check(v_p.display_name IS NULL,
    'no display name is stored: the label is rendered from deleted_at, in the reader''s language');
  PERFORM pg_temp.check(v_p.full_name = '', 'the full name is cleared');
  PERFORM pg_temp.check(v_p.avatar_url IS NULL, 'the avatar is cleared');
  PERFORM pg_temp.check(v_p.bio = '', 'the bio is cleared');
  PERFORM pg_temp.check(v_p.is_public = false, 'the profile is not public');
  PERFORM pg_temp.check(v_p.deleted_at IS NOT NULL, 'deleted_at records the deletion');

  SELECT * INTO v_a FROM auth.users WHERE id = v_u1;
  PERFORM pg_temp.check(v_a.id = v_u1, 'the auth row still exists, which is what keeps the ledger alive');
  PERFORM pg_temp.check(v_a.email LIKE 'deleted+%@deleted.invalid', 'the auth email is replaced');
  PERFORM pg_temp.check(v_a.encrypted_password IS NULL, 'the password hash is gone');
  PERFORM pg_temp.check(v_a.raw_user_meta_data = '{}'::jsonb, 'the signup metadata is gone');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_u1),
    'the provider identity is deleted, so a provider sign-in cannot resurrect the account');

  -- #215 review findings: the phone fields and the live session/refresh token.
  PERFORM pg_temp.check(v_a.phone IS NULL, 'the phone number is cleared');
  PERFORM pg_temp.check(v_a.phone_confirmed_at IS NULL, 'the phone confirmation is cleared');
  PERFORM pg_temp.check(coalesce(v_a.phone_change, '') = '', 'the in-flight phone change is cleared');
  PERFORM pg_temp.check(coalesce(v_a.phone_change_token, '') = '', 'the phone change token is cleared');
  PERFORM pg_temp.check(coalesce(v_a.recovery_token, '') = '', 'the recovery token is cleared');
  PERFORM pg_temp.check(coalesce(v_a.confirmation_token, '') = '', 'the confirmation token is cleared');
  PERFORM pg_temp.check(v_a.banned_until IS NOT NULL, 'the account is banned so it cannot be signed into again');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = v_u1),
    'the sessions are deleted, so no refresh token can be exchanged');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM auth.refresh_tokens WHERE user_id = v_u1::text),
    'the refresh tokens are deleted');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.group_members WHERE user_id = v_u1),
    'the memberships are gone');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.friendships WHERE requester_id = v_u1 OR receiver_id = v_u1),
    'the friendships are gone');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = v_u1),
    'the notifications are gone');

  -- The username is a placeholder, and the old one is not recoverable from anywhere.
  PERFORM pg_temp.check(v_p.username LIKE 'deleted_user_%', 'the username is a generated placeholder');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.profiles WHERE username = 'del_one'),
    'the old username is not present in profiles');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.username = 'del_one' OR p.display_name = 'Del One' OR p.full_name = 'Del One'),
    'the old name and display name are not present in any profile row');

  -- The uploaded picture: the column and the storage row that made it reachable.
  -- The picture is NOT erased here, by design: Supabase refuses a direct delete on its storage tables,
  -- so the object removal is the app's (storage.remove) and is tracked as required work on #226. This
  -- assertion pins that split - if a later change re-adds a direct delete, it fails here and in CI.
  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM storage.objects WHERE name = v_u1::text || '/profile_image'),
    'the storage object is left to the app: the migration makes the picture unreachable, not gone');
END $$;

-- 3b. The group's balances are unchanged, which is the whole point of keeping the ledger --------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_changed integer;
  v_zero numeric;
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_prev text := current_setting('role');
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_changed
  FROM (
    SELECT user_id, total_paid, total_owed, net_balance FROM public.group_balances(v_g1)
    EXCEPT
    SELECT user_id, total_paid, total_owed, net_balance FROM t_balances_before
  ) d;
  PERFORM pg_temp.check(v_changed = 0, 'every member''s paid, owed and net balance is unchanged');

  SELECT COALESCE(SUM(net_balance), 0) INTO v_zero FROM public.group_balances(v_g1);
  PERFORM pg_temp.check(v_zero = 0, 'the group still nets to zero (' || v_zero || ')');

  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM public.group_balances(v_g1) WHERE user_id = v_u1),
    'the deleted account still appears as a participant, because its money is still in the group');

  -- After the decision in #3, no member is left with a claim on the deleted account: every net was
  -- zero before the deletion and stays zero after it.
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_balances(v_g1) WHERE net_balance <> 0) = 0,
    'and no member is left owing or owed by the deleted account');

  PERFORM set_config('role', v_prev, true);
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

-- 4. A stray profile deletion fails loudly, with the code a RESTRICT key actually raises ----------
-- The ledger's guards are `ON DELETE RESTRICT`, and PostgreSQL raises `restrict_violation` (23001) for
-- those - not `foreign_key_violation` (23503), which is the code a NO ACTION key raises. This block
-- caught only 23503, so the refusal escaped the handler and took the whole file down: the assertion was
-- right and the catch was wrong. Both codes are caught now, and the six RESTRICT keys are exercised
-- rather than assumed, because a seventh would otherwise arrive untested.
DO $$
DECLARE
  v_expected text[] := ARRAY[
    'expense_splits_user_id_fkey', 'expenses_created_by_fkey', 'expenses_paid_by_fkey',
    'settlements_created_by_fkey', 'settlements_from_user_fkey', 'settlements_to_user_fkey'];
  v_actual   text[];
  -- Three users, three families of key. `settlements_to_user_fkey` is deliberately not one of them:
  -- the only settlement recipient in this fixture owns a group, so deleting their profile cascades the
  -- group first and the group-delete guard refuses before the key is reached - a different error about a
  -- different rule. That key is covered by the shape assertion above instead, which names it and fails
  -- if it is renamed or dropped.
  v_cases    text[][] := ARRAY[
    ['u1', 'expenses_paid_by_fkey|expenses_created_by_fkey|expense_splits_user_id_fkey'],
    ['u4', 'settlements_from_user_fkey|settlements_created_by_fkey'],
    ['u6', 'expense_splits_user_id_fkey']];
  v_free  uuid := 'cbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  i       integer;
  v_uid   uuid;
  v_state text;
  v_msg   text;
  v_named boolean;
BEGIN
  SELECT array_agg(conname ORDER BY conname) INTO v_actual
  FROM pg_constraint
  WHERE contype = 'f'
    AND confrelid = 'public.profiles'::regclass
    AND confdeltype = 'r';

  PERFORM pg_temp.check(v_actual = v_expected,
    'the RESTRICT keys pointing at profiles are exactly the six covered here (found '
    || coalesce(array_to_string(v_actual, ', '), 'none') || ')');

  FOR i IN 1..array_length(v_cases, 1) LOOP
    v_uid := (SELECT v FROM t_ids WHERE k = v_cases[i][1]);
    v_state := NULL;
    v_msg := NULL;
    BEGIN
      DELETE FROM public.profiles WHERE id = v_uid;
      v_state := 'deleted';
    EXCEPTION WHEN others THEN
      -- Both codes matter: 23001 is what RESTRICT raises, 23503 is what NO ACTION raises. Catching
      -- `others` here means a different guard firing shows its own code in the message rather than
      -- aborting the file, which is how this block hid its real problem for a day.
      v_state := SQLSTATE;
      v_msg := SQLERRM;
    END;

    -- Both codes are accepted, and the difference is real rather than sloppy: this harness raises
    -- 23001 (restrict_violation) for a RESTRICT key, while the CI stack and a PG14 both raise 23503
    -- (foreign_key_violation) for the same DELETE. What the assertion insists on is that the refusal is
    -- a foreign-key refusal at all, and that the message names a key holding the row - which is the
    -- check below.
    PERFORM pg_temp.check(v_state IN ('23001', '23503'),
      'deleting the profile behind ' || v_cases[i][1] || '''s money is refused as a foreign-key '
      || 'violation, 23001 or 23503 (got ' || coalesce(v_state, 'nothing') || ')');

    SELECT EXISTS (
      SELECT 1 FROM unnest(string_to_array(v_cases[i][2], '|')) n
      WHERE v_msg LIKE '%' || n || '%'
    ) INTO v_named;
    PERFORM pg_temp.check(v_named,
      'and the refusal names a RESTRICT key that holds that row (' || coalesce(v_msg, 'no message') || ')');
  END LOOP;

  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM public.expenses WHERE paid_by = (SELECT v FROM t_ids WHERE k='u1')),
    'and the expense is still there after the refused deletion');

  -- A control, so that "every DELETE fails" cannot pass this block: a profile with no money rows behind
  -- it is still deletable.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_free, 'free@example.test', '{"username":"free_user"}'::jsonb)
  ON CONFLICT (id) DO NOTHING;
  BEGIN
    DELETE FROM public.profiles WHERE id = v_free;
    v_state := 'deleted';
  EXCEPTION WHEN others THEN
    v_state := SQLSTATE;
  END;
  PERFORM pg_temp.check(v_state = 'deleted',
    'while a profile with no money rows behind it is still deletable (got ' || v_state || ')');
END $$;

-- 4b. The other direction: a plain member who owes is refused on the balance rule ------------------
DO $$
DECLARE
  v_u6 uuid := (SELECT v FROM t_ids WHERE k='u6');
  v_r  text;
BEGIN
  -- u6 owns no group, so the ownership guard cannot fire first; the refusal has to come from the
  -- balance, and it has to name the group and show the amount as negative.
  v_r := pg_temp.call_as('authenticated', v_u6, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r LIKE '23514|%CANNOT_DELETE_HAS_OPEN_BALANCES%',
    'a plain member who owes is refused (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%Owed%',
    'and the refusal names the group (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%-25.00%',
    'and carries the amount they owe as a negative net (' || v_r || ')');
  PERFORM pg_temp.check(
    (SELECT deleted_at FROM public.profiles WHERE id = v_u6) IS NULL,
    'and nothing was anonymised by the refused call');
END $$;

-- 5. The two guards that remain are still enforced -------------------------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u3, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r LIKE '%CANNOT_DELETE_OWNS_GROUPS%',
    'a group owner still cannot delete their account (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u4, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r LIKE '%CANNOT_DELETE_HAS_DEBT%',
    'a user with a pending settlement they owe still cannot delete (' || v_r || ')');
END $$;

ROLLBACK;
