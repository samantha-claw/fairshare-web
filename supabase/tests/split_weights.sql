-- [API] Stage 2B Step 5: the split weight is stored, returned, and refused where it makes no sense.
--
-- #125 is the bug this covers: expense_splits had a percentage column nothing wrote and no share
-- column at all, and get_group_details returned neither, so the edit form seeded a weight that never
-- came back, fell back to an even split, and rewrote the money when an untouched expense was saved.
-- A 1:2 split cannot be recovered from 3.34 and 6.66, so the weight is stored rather than derived.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/split_weights.sql
--
-- One transaction, rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid NOT NULL);
INSERT INTO t_ids VALUES
  ('u1', 'b4000000-0000-4000-8000-000000000001'),
  ('u2', 'b4000000-0000-4000-8000-000000000002'),
  ('g',  'b4000000-0000-4000-8000-0000000000a1'),
  ('e1', 'b4000000-0000-4000-8000-0000000000e1'),
  ('e2', 'b4000000-0000-4000-8000-0000000000e2'),
  ('e3', 'b4000000-0000-4000-8000-0000000000e3');

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT v, 'sw_' || k || '@example.test', jsonb_build_object('username', 'sw_' || k)
FROM t_ids WHERE k IN ('u1', 'u2');

-- The local throwaway database has no on_auth_user_created trigger (the baseline defines the
-- function but only Dev carries the trigger), so every suite seeds profiles itself. get_group_details
-- joins profiles, so without these rows the group comes back with no expenses at all.
INSERT INTO public.profiles (id, username, display_name)
SELECT v, 'sw_' || k, 'Split weight ' || k FROM t_ids WHERE k IN ('u1', 'u2')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Split weights', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', gen_random_uuid());

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g  uuid := (SELECT v FROM t_ids WHERE k='g');
  v_expense uuid;
  v_details jsonb;
  v_split jsonb;
  v_caught boolean;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 1. A shares split keeps its weight, and the read model returns it.
  v_expense := public.add_expense_custom_split(
    v_g, 'One to two', 10.00,
    jsonb_build_array(
      jsonb_build_object('user_id', v_u1, 'amount', 3.33, 'shares', 1),
      jsonb_build_object('user_id', v_u2, 'amount', 6.67, 'shares', 2)
    ),
    'shares', v_u1, 'other'
  );

  SELECT COALESCE(json_agg(json_build_object('user_id', s.user_id, 'shares', s.shares)), '[]'::json)
  INTO v_details
  FROM public.expense_splits s WHERE s.expense_id = v_expense;

  IF (SELECT count(*) FROM jsonb_array_elements(v_details) e WHERE (e->>'shares') IS NULL) <> 0 THEN
    RAISE EXCEPTION 'FAILED: a shares split did not store its weight, found %', v_details;
  END IF;

  IF (SELECT (e->>'shares')::int FROM jsonb_array_elements(v_details) e
      WHERE (e->>'user_id')::uuid = v_u2) <> 2 THEN
    RAISE EXCEPTION 'FAILED: the 2-share participant did not store 2, found %', v_details;
  END IF;

  -- 2. get_group_details carries the weight back to the form, which is what #125 needs.
  SELECT public.get_group_details(v_g) INTO v_details;

  SELECT s INTO v_split
  FROM jsonb_array_elements(v_details->'expenses') e,
       jsonb_array_elements(e->'expense_splits') s
  WHERE (e->>'id')::uuid = v_expense AND (s->>'user_id')::uuid = v_u2
  LIMIT 1;

  IF v_split IS NULL OR (v_split->>'shares') IS NULL THEN
    RAISE EXCEPTION 'FAILED: get_group_details did not return the share weight';
  END IF;

  IF (v_split->>'shares')::int <> 2 THEN
    RAISE EXCEPTION 'FAILED: get_group_details returned % shares, expected 2', v_split->>'shares';
  END IF;

  -- 3. Percentages that do not total exactly 100 are refused by the write path.
  v_caught := false;
  BEGIN
    PERFORM public.add_expense_custom_split(
      v_g, 'Ninety nine and a half', 10.00,
      jsonb_build_array(
        jsonb_build_object('user_id', v_u1, 'amount', 3.33, 'percentage', 33.33),
        jsonb_build_object('user_id', v_u2, 'amount', 6.67, 'percentage', 66.17)
      ),
      'percentage', v_u1, 'other'
    );
  EXCEPTION WHEN others THEN
    v_caught := true;
  END;

  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: percentages totalling 99.50 were accepted';
  END IF;

  -- 4. A weight on a split whose expense is not that kind is refused at insert, not stored and
  --    ignored. Written directly, because the RPC only sends what the form gives it.
  v_caught := false;
  BEGIN
    INSERT INTO public.expenses (id, group_id, name, amount, paid_by, split_type, created_by)
    VALUES ((SELECT v FROM t_ids WHERE k='e2'), v_g, 'Equal with a weight', 10.00, v_u1, 'equal', v_u1);
    INSERT INTO public.expense_splits (expense_id, user_id, amount, shares)
    VALUES ((SELECT v FROM t_ids WHERE k='e2'), v_u1, 10.00, 1);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a shares weight was accepted on an equal split';
  END IF;

  -- 5. And the other way round: a shares expense whose splits carry no weight is refused, because a
  --    row with no weight is exactly the shape #125 could not read back.
  v_caught := false;
  BEGIN
    INSERT INTO public.expenses (id, group_id, name, amount, paid_by, split_type, created_by)
    VALUES ((SELECT v FROM t_ids WHERE k='e3'), v_g, 'Shares with no weight', 10.00, v_u1, 'shares', v_u1);
    INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES ((SELECT v FROM t_ids WHERE k='e3'), v_u1, 10.00);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a shares split with no weight was stored';
  END IF;
END $$;

ROLLBACK;
