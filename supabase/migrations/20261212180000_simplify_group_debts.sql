-- [DB] #58 (RFC #2) Step 4: one deterministic debt simplifier.
--
-- The settle tab and the PDF need a set of transfers that clears a group's debts with no client-side
-- arithmetic. Before this, `lib/debt-simplifier.ts` did it in the browser, which meant the number a
-- user saw and the number the database would accept could disagree, and the app's version dropped
-- transfers at or below one cent (#37).
--
-- WHAT THIS GUARANTEES
--
--   * **Deterministic.** Creditors and debtors are sorted by (amount DESC, user_id ASC), so the same
--     group always produces the same transfers, on every machine and in every session.
--   * **Exact.** Every amount is an integer number of minor units and each transfer is
--     `min(remaining_credit, remaining_debt)`, so the plan sums exactly to the positive nets. A
--     one-cent debt produces a one-cent transfer; nothing is dropped for being small.
--   * **At most n-1 transfers** for n participants with a non-zero net, which is the greedy bound.
--   * **Per currency, never across.** A legacy group's buckets are simplified separately, and no
--     transfer is ever expressed in a currency it does not belong to.
--   * **Refuses to guess.** If a bucket does not sum to zero - which can only happen while the splits
--     do not sum to their amounts, the state #114's triggers forbid - it raises instead of emitting a
--     plan that cannot clear the debts.
--
-- The output is `(from_user, to_user, amount, currency)` with `amount` in **integer minor units**,
-- which is the unit `lib/money.ts` works in. The caller formats; it does not compute.

CREATE OR REPLACE FUNCTION public.simplify_group_debts(_group_id uuid)
RETURNS TABLE (from_user uuid, to_user uuid, amount bigint, currency text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_caller     uuid := auth.uid();
  v_allowed    boolean;
  v_currency   text;
  v_credit_ids uuid[];
  v_credit_amt bigint[];
  v_debit_ids  uuid[];
  v_debit_amt  bigint[];
  v_credit_total bigint;
  v_debit_total  bigint;
  v_i integer;
  v_j integer;
  v_take bigint;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Same guard as group_balances: a member of the group, or its owner. An outsider learns nothing.
  SELECT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_caller
    UNION ALL
    SELECT 1 FROM public.groups g
    WHERE g.id = _group_id AND g.owner_id = v_caller
  ) INTO v_allowed;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'You are not a member of this group' USING ERRCODE = '42501';
  END IF;

  FOR v_currency IN
    SELECT DISTINCT b.currency FROM public.group_balances(_group_id) b ORDER BY b.currency
  LOOP
    -- Creditors: positive nets, largest first, ties broken by user id.
    SELECT array_agg(c.uid ORDER BY c.minor DESC, c.uid ASC),
           array_agg(c.minor ORDER BY c.minor DESC, c.uid ASC),
           COALESCE(SUM(c.minor), 0)
      INTO v_credit_ids, v_credit_amt, v_credit_total
    FROM (
      SELECT b.user_id AS uid, round(b.net_balance * 100)::bigint AS minor
      FROM public.group_balances(_group_id) b
      WHERE b.currency = v_currency AND round(b.net_balance * 100) > 0
    ) c;

    -- Debtors: negative nets, largest debt first, ties broken by user id.
    SELECT array_agg(d.uid ORDER BY d.minor DESC, d.uid ASC),
           array_agg(d.minor ORDER BY d.minor DESC, d.uid ASC),
           COALESCE(SUM(d.minor), 0)
      INTO v_debit_ids, v_debit_amt, v_debit_total
    FROM (
      SELECT b.user_id AS uid, -round(b.net_balance * 100)::bigint AS minor
      FROM public.group_balances(_group_id) b
      WHERE b.currency = v_currency AND round(b.net_balance * 100) < 0
    ) d;

    CONTINUE WHEN COALESCE(array_length(v_credit_amt, 1), 0) = 0
              AND COALESCE(array_length(v_debit_amt, 1), 0) = 0;

    IF v_credit_total <> v_debit_total THEN
      RAISE EXCEPTION 'the % bucket of group % does not balance: % owed against % owing',
        v_currency, _group_id, v_credit_total, v_debit_total
        USING ERRCODE = '23514',
              HINT = 'This can only happen while some expense''s splits do not sum to its amount.';
    END IF;

    v_i := 1;
    v_j := 1;

    WHILE v_i <= array_length(v_debit_amt, 1) AND v_j <= array_length(v_credit_amt, 1) LOOP
      v_take := LEAST(v_debit_amt[v_i], v_credit_amt[v_j]);

      IF v_take > 0 THEN
        from_user := v_debit_ids[v_i];
        to_user   := v_credit_ids[v_j];
        amount    := v_take;
        currency  := v_currency;
        RETURN NEXT;
      END IF;

      v_debit_amt[v_i]  := v_debit_amt[v_i] - v_take;
      v_credit_amt[v_j] := v_credit_amt[v_j] - v_take;

      IF v_debit_amt[v_i] = 0 THEN
        v_i := v_i + 1;
      END IF;
      IF v_credit_amt[v_j] = 0 THEN
        v_j := v_j + 1;
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.simplify_group_debts(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.simplify_group_debts(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.simplify_group_debts(uuid) TO authenticated;
