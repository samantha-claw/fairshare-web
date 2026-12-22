-- [DB] Track B: a settlement is recorded in its group's currency and stays in it.
--
-- #121 documented what the write path actually did: `settlements.currency` was filled from the group
-- when it arrived NULL, and any other value was accepted as long as it was three capital letters. A
-- service-role writer could stamp EGP into a JPY group and nothing objected. This suite pins the two
-- halves of the fix - refuse a mismatch on insert, refuse any change on update - and pins the case
-- that made the split necessary: a group that changes currency after a settlement exists must still
-- be able to approve that settlement.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/settlement_currency_guard.sql
--
-- One transaction, rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid NOT NULL);
INSERT INTO t_ids VALUES
  ('u1', 'c5000000-0000-4000-8000-000000000001'),
  ('u2', 'c5000000-0000-4000-8000-000000000002'),
  ('ge', 'c5000000-0000-4000-8000-0000000000a1'),
  ('gj', 'c5000000-0000-4000-8000-0000000000a2'),
  ('s1', 'c5000000-0000-4000-8000-0000000000b1'),
  ('s2', 'c5000000-0000-4000-8000-0000000000b2'),
  ('s3', 'c5000000-0000-4000-8000-0000000000b3'),
  ('e1', 'c5000000-0000-4000-8000-0000000000e1');

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT v, 'scg_' || k || '@example.test', jsonb_build_object('username', 'scg_' || k)
FROM t_ids WHERE k IN ('u1', 'u2');

INSERT INTO public.profiles (id, username, display_name)
SELECT v, 'scg_' || k, 'Settlement currency ' || k FROM t_ids WHERE k IN ('u1', 'u2')
ON CONFLICT (id) DO NOTHING;

-- Two groups: one that keeps its currency, one that changes it mid-suite.
INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='ge'), 'Guard EGP', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='gj'), 'Guard JPY', (SELECT v FROM t_ids WHERE k='u1'), 'JPY');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='ge'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='ge'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='gj'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='gj'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

-- u1 owes u2 5.00 EGP, so create_settlement has a real debt to settle below.
INSERT INTO public.expenses (id, group_id, name, amount, paid_by, split_type, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='ge'), 'Guard dinner', 10.00,
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'));

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 5.00);

-- ─── the guard itself, driven with direct writes (the writers that can reach the column) ───────────
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_gj uuid := (SELECT v FROM t_ids WHERE k='gj');
  v_s2 uuid := (SELECT v FROM t_ids WHERE k='s2');
  v_cur text;
  v_status settlement_status;
  v_caught boolean;
BEGIN
  -- 1. NULL still fills from the group: unchanged behaviour, and the only path the RPCs use.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by)
  VALUES ((SELECT v FROM t_ids WHERE k='s1'), v_gj, v_u1, v_u2, 100.00, v_u1);

  SELECT currency INTO v_cur FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s1');
  IF v_cur IS DISTINCT FROM 'JPY' THEN
    RAISE EXCEPTION 'FAILED: a NULL currency did not fill from the group, stored %', v_cur;
  END IF;

  -- 2. An explicit currency that matches the group is accepted, which is what create_settlement does.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by)
  VALUES (v_s2, v_gj, v_u2, v_u1, 50.00, 'JPY', v_u1);

  -- 3. An explicit currency that does not match the group is refused.
  v_caught := false;
  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by)
    VALUES ((SELECT v FROM t_ids WHERE k='s3'), v_gj, v_u1, v_u2, 10.00, 'EGP', v_u1);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a settlement was stored in EGP inside a JPY group';
  END IF;

  -- 4. A malformed currency is still refused too. Either layer may catch it; what matters is that a
  --    value which is not the group's currency never lands in the row.
  v_caught := false;
  BEGIN
    INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, created_by)
    VALUES (v_gj, v_u1, v_u2, 10.00, 'jpy', v_u1);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a lowercase currency code was stored';
  END IF;

  -- 5. The stored currency cannot be edited to another one.
  v_caught := false;
  BEGIN
    UPDATE public.settlements SET currency = 'EGP' WHERE id = v_s2;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a stored settlement currency was changed to another currency';
  END IF;

  -- 6. The case the split exists for: the group changes currency, and the old settlement is still
  --    approvable. Comparing currency to the group's *current* currency on update would fail here.
  -- #435: unreachable through the product once money exists; the fixture uses the documented repair
  -- switch, which is also the only way a pre-#435 row got here.
  PERFORM set_config('fairshare.allow_group_currency_change', 'on', true);
  UPDATE public.groups SET currency = 'KWD' WHERE id = v_gj;
  PERFORM set_config('fairshare.allow_group_currency_change', 'off', true);

  UPDATE public.settlements SET status = 'completed', settled_at = now() WHERE id = v_s2;

  SELECT currency, status INTO v_cur, v_status FROM public.settlements WHERE id = v_s2;
  IF v_cur IS DISTINCT FROM 'JPY' OR v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'FAILED: approving an old settlement in a group that changed currency moved it to % / %',
      v_cur, v_status;
  END IF;

  -- 7. A new settlement now follows the group's new currency, so one group can legitimately hold rows
  --    in two buckets - which is exactly why update must compare against the row, not the group.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by)
  VALUES ((SELECT v FROM t_ids WHERE k='s3'), v_gj, v_u1, v_u2, 25.00, v_u1);

  SELECT currency INTO v_cur FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s3');
  IF v_cur IS DISTINCT FROM 'KWD' THEN
    RAISE EXCEPTION 'FAILED: a settlement recorded after the group changed currency stored %', v_cur;
  END IF;

  -- 8. And the currency the group used to have is no longer accepted for a new row.
  v_caught := false;
  BEGIN
    INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, created_by)
    VALUES (v_gj, v_u2, v_u1, 5.00, 'JPY', v_u1);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a settlement was stored in the group''s previous currency';
  END IF;
END $$;

-- ─── the write paths the app actually uses are untouched ──────────────────────────────────────────
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_ge uuid := (SELECT v FROM t_ids WHERE k='ge');
  v_id uuid;
  v_cur text;
  v_status settlement_status;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 9. create_settlement passes the group's currency explicitly, so the new insert check must accept
  --    it without the caller knowing anything about the guard.
  v_id := public.create_settlement(v_ge, v_u2, 5.00);

  SELECT currency INTO v_cur FROM public.settlements WHERE id = v_id;
  IF v_cur IS DISTINCT FROM 'EGP' THEN
    RAISE EXCEPTION 'FAILED: create_settlement stored currency % in an EGP group', v_cur;
  END IF;

  -- 10. Approving it only touches status and settled_at, so the immutability branch must let it pass.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  PERFORM public.respond_to_settlement(v_id, 'approve');

  SELECT currency, status INTO v_cur, v_status FROM public.settlements WHERE id = v_id;
  IF v_cur IS DISTINCT FROM 'EGP' OR v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'FAILED: the approved settlement reads % / %', v_cur, v_status;
  END IF;

  EXECUTE 'SET LOCAL ROLE NONE';
END $$;

-- ─── the trigger has to cover UPDATE, which is the half that was missing ──────────────────────────
DO $$
DECLARE
  v_tgtype smallint;
BEGIN
  SELECT t.tgtype INTO v_tgtype
  FROM pg_trigger t
  WHERE t.tgrelid = 'public.settlements'::regclass
    AND t.tgname = 'trg_set_settlement_currency'
    AND NOT t.tgisinternal;

  IF v_tgtype IS NULL THEN
    RAISE EXCEPTION 'FAILED: trg_set_settlement_currency is missing';
  END IF;

  IF (v_tgtype & 4) = 0 THEN
    RAISE EXCEPTION 'FAILED: trg_set_settlement_currency does not fire on INSERT (tgtype %)', v_tgtype;
  END IF;

  IF (v_tgtype & 16) = 0 THEN
    RAISE EXCEPTION 'FAILED: trg_set_settlement_currency does not fire on UPDATE (tgtype %)', v_tgtype;
  END IF;

  IF (v_tgtype & 2) = 0 OR (v_tgtype & 1) = 0 THEN
    RAISE EXCEPTION 'FAILED: trg_set_settlement_currency is not a BEFORE ROW trigger (tgtype %)', v_tgtype;
  END IF;
END $$;

ROLLBACK;
