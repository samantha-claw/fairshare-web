-- [API] #171: the dashboard's range selector filters activity, not the group's creation date.
--
-- `app/[locale]/dashboard/page.tsx` read `group.created_at` against the window, so "Last 7 days" meant
-- "groups created in the last 7 days". Two things a user could see: a group used every day for a year
-- dropped off the dashboard under the default range, and a group created yesterday with nothing in it
-- appeared. LEAD's ruling on #3 (seq 2527) settled the reading - the range means activity in the window.
--
-- The change is one lateral, one key and one ORDER BY in `get_dashboard_data()`, and nothing else in the
-- function changes. This is a full restatement of the body from `20261226020000_group_archive.sql`, the
-- last migration to define the function, because CREATE OR REPLACE takes a whole body and a partial copy
-- would silently revert the migrations between it and now.
--
-- WHY THE FIELD HAS TO COME FROM HERE. The tempting client-side fix is to derive each group's last
-- activity from `recent_expenses`, which the same RPC already returns. That list is capped in this
-- function (`ORDER BY e.created_at DESC LIMIT 8`), so a group whose last expense fell off the end of it
-- would vanish from the dashboard - the same defect as filtering on creation date, with a longer fuse,
-- and invisible to any test whose fixture is smaller than the cap. So the date is read from the two
-- tables that record it, per group, in the reader.
--
-- WHY `last_activity_at` IS NULL AND NOT COALESCEd. A group with no expense and no settlement has no
-- activity; falling back to `created_at` in the field's own value would put a brand-new empty group
-- under "Last 7 days", which is the second consequence #171 names. The fallback lives where it belongs:
-- in the ordering, so an empty group still sorts somewhere stable, and in the client, which falls back
-- to `created_at` only when the field is absent from the payload (an older RPC shape, or this migration
-- rolled back). Present-and-null means "never used" and is filtered out.
--
-- WHAT IT COSTS. One index-backed max() per group per table: `idx_expenses_group_created` is
-- `(group_id, created_at DESC)`, so the expense side is a descent; `settlements_group_idx` is
-- `(group_id)`, so the settlement side reads that group's rows, which are few per group by nature.
-- `get_dashboard_data()` is STABLE, so the laterals are evaluated once per call, not per row.
--
-- WHAT IT DOES NOT CHANGE. The archive filter, the left-group rule, the currency buckets, the
-- `recent_expenses` list and every existing key on a group row stay exactly as they were. `last_activity_at`
-- is additive: a consumer that ignores it keeps today's behaviour.
--
-- The display half - the selector reading this field and the card naming the window - ships in the same
-- PR: `lib/dashboard-range.ts` and `app/[locale]/dashboard/page.tsx`.

CREATE OR REPLACE FUNCTION public.get_dashboard_data()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_profile JSON;
  v_groups JSON;
  v_recent JSON;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  -- Profile
  SELECT json_build_object(
    'display_name', COALESCE(display_name, 'User'),
    'avatar_url', COALESCE(avatar_url, '')
  ) INTO v_profile
  FROM profiles WHERE id = v_uid;

  -- Groups with balances. One definition, read once per group, and the caller's row in the group's
  -- own currency bucket: never a sum across currencies, which is the rule RFC #2 sets.
  WITH active_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid AND gm.left_at IS NULL
      -- #477: an archived group is not part of the dashboard's working set. It stays readable through
      -- my_archived_groups() and get_group_details(), which is where the archive page reads it.
      AND g.archived_at IS NULL
  ),
  -- A group the caller has left is still listed while it holds money for them. Leaving requires a zero
  -- balance, so a non-zero one can only come from an edit to a pre-leave expense; that member has to be
  -- able to see the balance and settle it, which is the "reappears in the balance and settle list" half
  -- of the soft-leave design in docs/DECISIONS.md.
  left_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid
      AND gm.left_at IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.group_balances(g.id) gb
        WHERE gb.user_id = v_uid
          AND (gb.net_balance <> 0 OR gb.total_paid <> 0 OR gb.total_owed <> 0)
      )
  ),
  user_groups AS (
    SELECT * FROM active_groups
    UNION
    SELECT * FROM left_groups
  )
  SELECT COALESCE(json_agg(json_build_object(
    'group_id', ug.id,
    'group_name', ug.name,
    'currency', ug.currency,
    'owner_id', ug.owner_id,
    'created_at', ug.created_at,
    'net_balance', COALESCE(b.net_balance, 0),
    -- Additive, so the row shape the app already reads is untouched. A legacy group can hold money in
    -- more than one currency; those buckets cannot be summed into net_balance, so they are reported
    -- beside it and the card can render them with their own symbol (#117).
    'other_currency_balances', COALESCE(oc.balances, '[]'::json),
    -- #171: when this group was last used - its newest expense or newest settlement, NULL when it has
    -- neither. The dashboard's range selector filters on this and not on `created_at`, so a group used
    -- this week is listed under "Last 7 days" even if it was created a year ago. It is deliberately not
    -- COALESCEd to `created_at` here: a group that was never used has no activity, and reporting its
    -- creation date under this name would list it under any window wide enough to hold its age - the
    -- other half of the defect this closes. The fallback to `created_at` belongs to the ordering below
    -- and to a client reading a payload that predates this field.
    'last_activity_at', la.at
  ) ORDER BY COALESCE(la.at, ug.created_at) DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
  LEFT JOIN LATERAL (
    SELECT gb.net_balance
    FROM public.group_balances(ug.id) gb
    WHERE gb.user_id = v_uid AND gb.currency = ug.currency
  ) b ON true
  LEFT JOIN LATERAL (
    SELECT json_agg(
             json_build_object('currency', gb.currency, 'net_balance', gb.net_balance)
             ORDER BY gb.currency
           ) AS balances
    FROM public.group_balances(ug.id) gb
    WHERE gb.user_id = v_uid
      AND gb.currency <> ug.currency
      AND (gb.net_balance <> 0 OR gb.total_paid <> 0 OR gb.total_owed <> 0)
  ) oc ON true
  -- #171: when this group was last used. `la.at` is NULL for a group with no expense and no
  -- settlement, which is a fact the client needs to tell apart from "this payload has no such field".
  LEFT JOIN LATERAL (
    SELECT GREATEST(
      (SELECT max(e.created_at) FROM public.expenses e WHERE e.group_id = ug.id),
      (SELECT max(s.created_at) FROM public.settlements s WHERE s.group_id = ug.id)
    ) AS at
  ) la ON true;

  -- Recent expenses
  SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) INTO v_recent FROM (
    SELECT
      e.id, e.name, e.amount, e.created_at, e.group_id, e.currency,
      json_build_object(
        'display_name', COALESCE(p.display_name, 'Unknown'),
        'avatar_url', COALESCE(p.avatar_url, '')
      ) as paid_by_profile,
      json_build_object('name', g.name, 'currency', g.currency) as expense_group
    FROM expenses e
    JOIN profiles p ON p.id = e.paid_by
    JOIN groups g ON g.id = e.group_id
    WHERE e.group_id IN (
      SELECT group_id FROM group_members WHERE user_id = v_uid AND left_at IS NULL
    )
    ORDER BY e.created_at DESC
    LIMIT 8
  ) t;

  RETURN json_build_object(
    'profile', v_profile,
    'groups', v_groups,
    'recent_expenses', v_recent
  );
END;
$function$;
