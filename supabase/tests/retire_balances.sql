-- [DB] Behavioural tests for #58 (RFC #2) Step 3, part 3: the stored `balances` table is retired.
--
-- What it pins down:
--
--   * `public.balances` no longer exists and `public.balances_archive` does - a rename, not a drop;
--   * the archive is not readable by `authenticated` or `anon`, and carries no policy: a rename would
--     otherwise carry the ACLs and the policy with it and leave archived balances readable by every
--     group member;
--   * the two writer functions and the two triggers that maintained the table are gone, so nothing can
--     quietly start writing a stored aggregate again;
--   * the ledger path still works without them: an expense and its splits can be written, and the one
--     definition sees the money.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/retire_balances.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_uid uuid := 'b4000000-0000-4000-8000-000000000001';
  v_gid uuid := 'b4000000-0000-4000-8000-0000000000a1';
  v_eid uuid := 'b4000000-0000-4000-8000-0000000000e1';
  v_net numeric;
BEGIN
  IF to_regclass('public.balances') IS NOT NULL THEN
    RAISE EXCEPTION 'FAILED: public.balances still exists';
  END IF;

  IF to_regclass('public.balances_archive') IS NULL THEN
    RAISE EXCEPTION 'FAILED: the table was dropped rather than archived';
  END IF;

  IF has_table_privilege('authenticated', 'public.balances_archive', 'SELECT') THEN
    RAISE EXCEPTION 'FAILED: authenticated can still read the archived balances';
  END IF;

  IF has_table_privilege('anon', 'public.balances_archive', 'SELECT') THEN
    RAISE EXCEPTION 'FAILED: anon can read the archived balances';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'balances_archive') THEN
    RAISE EXCEPTION 'FAILED: a policy survived the rename and still governs the archive';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('update_balances_on_split', 'update_balances_on_settlement_approved')
  ) THEN
    RAISE EXCEPTION 'FAILED: a writer function survived';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE NOT tgisinternal
      AND tgname IN ('trg_update_balances', 'trg_update_balances_settlement_approved')
  ) THEN
    RAISE EXCEPTION 'FAILED: a balance trigger survived on the ledger tables';
  END IF;

  -- The ledger path still works with the writers gone, and the definition sees the money.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_uid, 'rb_user@example.test', '{"username":"rb_user"}')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
  VALUES (v_gid, 'Retired balances group', v_uid, 'USD', 'b4000000-0000-4000-8000-0000000000f1')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_gid, v_uid, 'owner') ON CONFLICT DO NOTHING;

  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_eid, v_gid, 'After retirement', 25.00, 'USD', v_uid, v_uid)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_eid, v_uid, 25.00) ON CONFLICT DO NOTHING;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role','authenticated')::text, true);

  SELECT net_balance INTO v_net FROM public.group_balances(v_gid) WHERE user_id = v_uid AND currency = 'USD';
  IF v_net IS DISTINCT FROM 0.00 THEN
    RAISE EXCEPTION 'FAILED: a self-paid expense left the payer with a net of %, expected 0.00', COALESCE(v_net::text, 'NULL');
  END IF;
END $$;

ROLLBACK;
