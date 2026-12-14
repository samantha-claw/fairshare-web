-- [DB] Rollback for 20261212280000_leave_group_uses_group_balances.sql.
--
-- Restores the previous leave_group verbatim, inline balance arithmetic included, as it stood at the
-- end of 20261212190000_group_members_soft_leave.sql. That restores the duplication #229 removed,
-- which is the point: a rollback returns the schema to the state before this migration, not to a
-- better one.

CREATE OR REPLACE FUNCTION public.leave_group(_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner    uuid;
  v_currency text;
  v_net      numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- Not a member: the desired end state already holds, so this is a no-op rather than an error. Same
  -- decision as #87's remove_member_from_group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid AND gm.left_at IS NULL
  ) THEN
    RETURN;
  END IF;

  SELECT g.owner_id INTO v_owner FROM public.groups g WHERE g.id = _group_id;

  IF v_owner = v_uid THEN
    RAISE EXCEPTION 'The group owner cannot leave the group' USING ERRCODE = '42501';
  END IF;

  -- Money rule: any non-zero bucket in any currency refuses the leave, and the message names the
  -- currency so the app can say which one.
  SELECT bucket.currency, bucket.net
    INTO v_currency, v_net
  FROM (
    WITH g AS (
      SELECT gr.currency FROM public.groups gr WHERE gr.id = _group_id
    ),
    paid AS (
      SELECT e.currency AS cur, SUM(e.amount) AS total
      FROM public.expenses e
      WHERE e.group_id = _group_id AND e.paid_by = v_uid
      GROUP BY e.currency
    ),
    owed AS (
      SELECT e.currency AS cur, SUM(es.amount) AS total
      FROM public.expense_splits es
      JOIN public.expenses e ON e.id = es.expense_id
      WHERE e.group_id = _group_id AND es.user_id = v_uid
      GROUP BY e.currency
    ),
    sent AS (
      -- Bucketed by the settlement's own currency. Crediting every settlement to the group's current
      -- currency, as this did before, disagrees with group_balances on any group that changed
      -- currency after a settlement was stamped.
      SELECT s.currency AS cur, SUM(s.amount) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.from_user = v_uid AND s.status = 'completed'
      GROUP BY s.currency
    ),
    received AS (
      SELECT s.currency AS cur, SUM(s.amount) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
      GROUP BY s.currency
    ),
    curs AS (
      SELECT currency AS cur FROM g
      UNION
      SELECT cur FROM paid
      UNION
      SELECT cur FROM owed
      UNION
      SELECT cur FROM sent
      UNION
      SELECT cur FROM received
    )
    SELECT c.cur AS currency,
           COALESCE(p.total, 0) - COALESCE(o.total, 0)
           + COALESCE(se.total, 0) - COALESCE(re.total, 0)
           AS net
    FROM curs c
    LEFT JOIN paid p ON p.cur = c.cur
    LEFT JOIN owed o ON o.cur = c.cur
    LEFT JOIN sent se ON se.cur = c.cur
    LEFT JOIN received re ON re.cur = c.cur
  ) bucket
  WHERE bucket.net <> 0
  LIMIT 1;

  IF v_net IS NOT NULL THEN
    RAISE EXCEPTION 'Your balance in this group is not settled: % %', round(v_net, 2), v_currency
      USING ERRCODE = '23514';
  END IF;

  -- Soft leave (#15, docs/DECISIONS.md "Soft leave"): the row stays and records when the member left,
  -- so their expenses and splits keep a name and their balances stay visible until they are settled.
  UPDATE public.group_members
  SET left_at = now()
  WHERE group_id = _group_id AND user_id = v_uid AND left_at IS NULL;
END;
$function$;
