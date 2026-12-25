-- [DB] #662: a settlement's activity row carries the currency it was recorded in.
--
-- THE GAP. The activity feed prints an amount per row. `expense_added` and `expense_deleted` have
-- carried `currency` in `activity_log.metadata` since the baseline trigger wrote them. Every
-- settlement action - `settlement_recorded`, `settlement_initiated`, `settlement_approved`,
-- `settlement_rejected`, `settlement_deleted` - writes an amount and no currency, so a row can only be
-- labelled by reaching for a currency from somewhere else. There is no correct somewhere else:
--
--   * NOT THE GROUP'S CURRENT CURRENCY. `settlements.currency` has existed since
--     `20261212140000_group_balance_definition`, stamped at insert by `set_settlement_currency` and
--     immutable on UPDATE by the same function. The group's currency can still move after a settlement
--     exists - `change_group_currency` (`20261222180000`) refuses while the group holds any expense or
--     settlement, but the lock is CURRENT STATE, not a history: cancel or delete the last rows and the
--     change is allowed again. The activity row survives the delete, so joining `groups(currency)` onto
--     a settlement event relabels history exactly in the case that matters - a group that settles up,
--     empties, and changes currency.
--   * NOT A NEW COLUMN. `settlements.currency` is already the write-time stamp and is already immutable.
--     What is missing is the copy the feed reads, and for `settlement_deleted` the settlement row is
--     gone by the time the log row is written, so `metadata` is the only place that fact can survive.
--     `cancel_settlement` still holds the row it deleted when it writes the log, which is why the value
--     is available there and nowhere later.
--
-- WHAT THIS DOES. Adds one key to one `jsonb_build_object` in each of the four writers that emit those
-- actions. No column, no default, no trigger, no new function. The value comes from the settlement row
-- in every case: `NEW.currency` in the insert trigger, `v_currency` (the group's currency, read and
-- stamped into the row this function is about to insert) in `create_settlement`, and
-- `v_settlement.currency` in `respond_to_settlement` and `cancel_settlement`, both of which already
-- select the row.
--
-- WHY THE FOUR FUNCTIONS ARE RESTATED RATHER THAN A TRIGGER ADDED. A BEFORE INSERT trigger on
-- `activity_log` could fill `metadata.currency` by looking the settlement up - except for
-- `settlement_deleted`, where the lookup runs after the DELETE in the same transaction and finds
-- nothing. Covering three actions by trigger and the fourth by function would put one rule in two
-- places, and the next writer of a settlement action would be governed by whichever it happened to be.
-- Restating the writers keeps the value where the row is, which is where `expense_added` gets it.
--
-- ACLS ARE UNCHANGED. `CREATE OR REPLACE FUNCTION` keeps the existing owner and grants, so no REVOKE or
-- GRANT is restated here; the four functions keep exactly the permissions they had.
--
-- BACKFILL, MEASURED ON DEV. 176 settlement-action rows exist and none carries a currency. The backfill
-- can address 118 of them, the ones with a `settlement_id`:
--
--   * 82 point at a settlement that still exists and are filled from it - an exact value, not a guess;
--   * 36 point at a settlement that no longer exists (18 `settlement_recorded`, 13
--     `settlement_deleted`, 2 `settlement_rejected`, 2 `settlement_approved`, 1 `settlement_initiated`)
--     and cannot be recovered from any column.
--
-- The other 58 are `settlement_initiated` rows with no `settlement_id` at all, and where they came from
-- is a correction worth recording because the first version of this comment got it wrong:
--
--   * `authenticated` does NOT hold INSERT on `activity_log`. `20261211210000_grant_matrix` lists it
--     under "Deliberately NOT granted", with the reason that the client's two inserts moved into the
--     RPCs in #28, and the only grant added since is SELECT (`20261212330000`). A browser cannot write
--     this table today.
--   * No writer in this tree produces their shape. Every `settlement_initiated` insert in
--     `supabase/migrations/` builds `jsonb_build_object('settlement_id', ...)`; these rows carry
--     `{"type", "amount", "to_user"}` and nothing else.
--   * They are dated 2026-02-21 to 2026-11-22, all of them before this repository's first migration
--     (`20261210202000`).
--
-- So they were written by a path that predates this repo and is not in it - most likely the client
-- inserting directly, under a grant that has since been revoked - and nothing here can reconstruct
-- their settlement. They are left alone, and the app renders them without an amount because they carry
-- no currency either.
--
-- So 82 rows gain a currency and 94 keep none. Those 94 are LEFT WITHOUT one rather than stamped with
-- the group's present currency, because that stamp is the relabelling this migration exists to stop and
-- a wrong code is worse than a missing one. The app says "not recorded" for them; it is a bounded,
-- countable set that can only shrink.
--
-- Expected state after the apply, for the check against the record on #3: settlement-action rows with a
-- currency 0 -> 82, without one 176 -> 94.
--
-- THE OWNERS, AND THE SPLIT, MEASURED PER GROUP. Six groups, five owner accounts. The three buckets sum
-- to the total, and the 118 addressable is the first two together - an earlier version of this comment
-- wrote "46 = 34 + 12 + 23", which adds to 69, and "118 = 82 + 36 + 58", which adds to 176. Both are
-- corrected here, because arithmetic that does not add up is the fastest way to make a reader distrust
-- the parts that are right. Columns: exact + unrecoverable + no `settlement_id` = total.
--
--   group     owner      exact  gone  no id  total
--   group 1   account A     34    12     23     69
--   group 2   account B     14    14     13     41
--   group 3   account C     18     0      9     27
--   group 4   account B      8     4      6     18
--   group 5   account D      6     6      6     18
--   group 6   account E      2     0      1      3
--   ------------------------------------------------------------------
--   five accounts                            82    36     58    176
--
-- The accounts and groups are labelled A-E and 1-6 on purpose: the counts are the record. The handles
-- and group names are other people's data, they were never needed to describe this backfill, and they
-- must not be restored.
--
-- So 118 addressable (82 + 36), 58 not, 176 in total - which is the same 176 the paragraph above
-- divides into 82 stamped and 94 left.
--
-- WHAT THE LABELS PROVE, AND WHAT THEY DO NOT. Each of these six groups has an owner_id that resolves
-- to an auth user and a profile. There are FIVE owner accounts across the six groups - account B owns
-- two of them, groups 2 and 4 - and the labels A-E stand one-to-one for those five, which is a
-- redaction, not a guess. What the data does NOT do is tie any of them to a particular person: no
-- account on Dev carries the verified phone number we hold, and the one email address we can bind to
-- the owner belongs to an account that owns no group and appears in none of these counts. So the ask is
-- not "these are your rows"; it is one approval for a write to Dev's rows, from the person who owns the
-- environment, and this file does not claim more than that.
--
-- ONE DEFECT NOTICED, NOT FIXED HERE. `20261217184500_cap_pending_settlements.sql` ends
-- `create_settlement` with `$function$` and no semicolon; psql executes a statement at end of file, which
-- is why it applied. The restatement below carries the semicolon. The applied migration file itself is
-- left alone - editing a migration that has run is a worse habit than the missing character.

CREATE OR REPLACE FUNCTION public.log_settlement_recorded()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    NEW.group_id,
    NEW.created_by,
    'settlement_recorded',
    jsonb_build_object(
      'settlement_id', NEW.id,
      'from_user', NEW.from_user,
      'to_user', NEW.to_user,
      'amount', NEW.amount,
      'currency', NEW.currency
    )
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_settlement(_group_id uuid, _to_user uuid, _amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_currency text;
  v_net      numeric;
  v_pending  numeric;
  v_id       uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL OR _to_user IS NULL OR _amount IS NULL THEN
    RAISE EXCEPTION 'group, recipient and amount are all required' USING ERRCODE = '22004';
  END IF;

  IF _to_user = v_uid THEN
    RAISE EXCEPTION 'You cannot record a settlement to yourself' USING ERRCODE = '22023';
  END IF;

  IF _amount <= 0 THEN
    RAISE EXCEPTION 'The amount must be greater than zero' USING ERRCODE = '22023';
  END IF;

  IF _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'The amount cannot have more than two decimals' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You are not a member of this group' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = _to_user
  ) THEN
    RAISE EXCEPTION 'The recipient is not a member of this group' USING ERRCODE = '22023';
  END IF;

  SELECT gr.currency INTO v_currency FROM public.groups gr WHERE gr.id = _group_id;

  IF v_currency IS NULL THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = '22023';
  END IF;

  -- Net debt for the caller in the group's currency, recomputed from the ledger.
  WITH paid AS (
    SELECT COALESCE(SUM(e.amount), 0) AS total
    FROM public.expenses e
    WHERE e.group_id = _group_id AND e.paid_by = v_uid AND e.currency = v_currency
  ),
  owed AS (
    SELECT COALESCE(SUM(es.amount), 0) AS total
    FROM public.expense_splits es
    JOIN public.expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id AND es.user_id = v_uid AND e.currency = v_currency
  ),
  sent AS (
    SELECT COALESCE(SUM(s.amount), 0) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.from_user = v_uid AND s.status = 'completed'
      AND s.currency = v_currency
  ),
  received AS (
    SELECT COALESCE(SUM(s.amount), 0) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
      AND s.currency = v_currency
  )
  SELECT (SELECT total FROM paid) - (SELECT total FROM owed)
         + (SELECT total FROM sent) - (SELECT total FROM received)
    INTO v_net;

  -- A caller who owes nothing has nothing to settle. This is a precondition they cannot satisfy by
  -- retrying, so it is 22023 rather than the 23514 the app maps to "your balance changed, refresh".
  IF v_net >= 0 THEN
    RAISE EXCEPTION 'You do not owe money in this group, so there is nothing to settle'
      USING ERRCODE = '22023';
  END IF;

  IF _amount > -v_net THEN
    RAISE EXCEPTION 'The amount is more than you owe in this group: % %', round(-v_net, 2), v_currency
      USING ERRCODE = '23514';
  END IF;

  -- #92: pending requests count against the same debt. Without this a caller can create any number of
  -- pending settlements for one debt - the per-request check above passes every time - and each one
  -- notifies the recipient. Approval already refuses the second one, so the ledger was never at risk;
  -- what this stops is the notification spam and the pile of meaningless rows.
  --
  -- The cap is the group-wide pending total rather than a per-recipient one, because `v_net` is the
  -- caller's group-wide net: capping per recipient would let a caller exceed their debt by spreading
  -- the same requests across people. Instalments stay legitimate as long as they fit inside the debt.
  SELECT COALESCE(SUM(s.amount), 0) INTO v_pending
  FROM public.settlements s
  WHERE s.group_id = _group_id
    AND s.from_user = v_uid
    AND s.status = 'pending'
    AND s.currency = v_currency;

  IF v_pending + _amount > -v_net THEN
    RAISE EXCEPTION 'You already have % % pending in this group, so you can request at most % more',
      round(v_pending, 2), v_currency, round(GREATEST(-v_net - v_pending, 0), 2)
      USING ERRCODE = 'P0092',
            DETAIL = format('pending=%s room=%s currency=%s',
                            round(v_pending, 2),
                            round(GREATEST(-v_net - v_pending, 0), 2),
                            v_currency);
  END IF;

  -- Everything the client used to choose is decided here: sender, creator, status, notes.
  INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, notes, status, created_by)
  VALUES (_group_id, v_uid, _to_user, _amount, v_currency, 'Settle up', 'pending', v_uid)
  RETURNING id INTO v_id;

  -- The log row the client used to insert. settlement_recorded is written by the insert trigger; this
  -- one says the request was initiated by the sender.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'settlement_initiated',
    jsonb_build_object('settlement_id', v_id, 'amount', _amount, 'to_user', _to_user, 'type', 'settlement',
                        'currency', v_currency)
  );

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_settlement(p_settlement_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_settlement RECORD;
  v_currency   text;
  v_net        numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_settlement_id IS NULL OR p_action IS NULL THEN
    RAISE EXCEPTION 'settlement id and action are both required' USING ERRCODE = '22004';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action. Must be "approve" or "reject".' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = p_settlement_id AND to_user = v_uid AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or you are not the recipient'
      USING ERRCODE = '23514';
  END IF;

  IF p_action = 'approve' THEN
    -- The bucket is the settlement's own currency, not the group's current one: a group that changed
    -- currency since the settlement was stamped must not have that settlement reinterpreted.
    v_currency := v_settlement.currency;

    WITH paid AS (
      SELECT COALESCE(SUM(e.amount), 0) AS total
      FROM public.expenses e
      WHERE e.group_id = v_settlement.group_id AND e.paid_by = v_settlement.from_user
        AND e.currency = v_currency
    ),
    owed AS (
      SELECT COALESCE(SUM(es.amount), 0) AS total
      FROM public.expense_splits es
      JOIN public.expenses e ON e.id = es.expense_id
      WHERE e.group_id = v_settlement.group_id AND es.user_id = v_settlement.from_user
        AND e.currency = v_currency
    ),
    sent AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = v_settlement.group_id AND s.from_user = v_settlement.from_user
        AND s.status = 'completed' AND s.id <> v_settlement.id
        AND s.currency = v_currency
    ),
    received AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = v_settlement.group_id AND s.to_user = v_settlement.from_user
        AND s.status = 'completed'
        AND s.currency = v_currency
    )
    SELECT (SELECT total FROM paid) - (SELECT total FROM owed)
           + (SELECT total FROM sent) - (SELECT total FROM received)
      INTO v_net;

    IF v_net >= 0 OR v_settlement.amount > -v_net THEN
      RAISE EXCEPTION 'The debt behind this settlement changed: % % is no longer owed',
        round(CASE WHEN v_net < 0 THEN -v_net ELSE 0 END, 2), v_currency
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.settlements
    SET status = 'completed', settled_at = NOW()
    WHERE id = p_settlement_id;

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      v_uid,
      'settlement_approved',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user,
        'currency', v_settlement.currency
      )
    );
  ELSE
    UPDATE public.settlements
    SET status = 'rejected'
    WHERE id = p_settlement_id;

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      v_uid,
      'settlement_rejected',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user,
        'currency', v_settlement.currency
      )
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_settlement(_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_settlement RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _settlement_id IS NULL THEN
    RAISE EXCEPTION 'settlement id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone, so the branches below can tell "not yours" from "not there". The row is locked
  -- before any decision is made, as it was when the filter was in the WHERE clause.
  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = _settlement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no settlement to cancel'
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.from_user <> v_uid THEN
    RAISE EXCEPTION 'Settlement not yours to cancel'
      USING ERRCODE = '23514',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.status <> 'pending' THEN
    RAISE EXCEPTION 'That settlement is already %', v_settlement.status
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s status=%s', _settlement_id, v_settlement.status);
  END IF;

  DELETE FROM public.settlements WHERE id = _settlement_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    v_settlement.group_id,
    v_uid,
    'settlement_deleted',
    jsonb_build_object(
      'settlement_id', _settlement_id,
      'amount', v_settlement.amount,
      'to_user', v_settlement.to_user,
      'type', 'settlement',
      'currency', v_settlement.currency
    )
  );
END;
$function$;

-- ─── Backfill: the exact value where the settlement still exists ──────────────────────────────────
-- Joined on text so a malformed `settlement_id` cannot raise a cast error mid-migration; the action
-- filter is the same set the writers above produce.
WITH target AS (
  SELECT al.id, al.metadata, al.metadata->>'settlement_id' AS settlement_id
  FROM public.activity_log al
  WHERE al.action IN (
          'settlement_recorded'::public.activity_action,
          'settlement_initiated'::public.activity_action,
          'settlement_approved'::public.activity_action,
          'settlement_rejected'::public.activity_action,
          'settlement_deleted'::public.activity_action
        )
    AND al.metadata ? 'settlement_id'
    AND NOT al.metadata ? 'currency'
)
UPDATE public.activity_log al
SET metadata = t.metadata || jsonb_build_object('currency', s.currency)
FROM target t
JOIN public.settlements s ON s.id::text = t.settlement_id
WHERE al.id = t.id;
