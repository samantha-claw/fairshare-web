-- [DB] #477: a group that has ever had a settlement approved or rejected can never be deleted, so the exit
-- offered for it is archiving rather than deletion. Archiving itself is open to any owner (see below).
--
-- THE DEAD END THIS CLOSES. `guard_group_delete()` counted every settlement row regardless of status, so
-- a group whose only settlement was completed or rejected could never be deleted: the row blocked the
-- delete, the sender could no longer cancel it, and no policy allowed removing it. The only exit was a
-- service-role delete outside the product. #512 proved that in SQL. The user's ruling: archive it.
--
-- WHAT ARCHIVE IS. `archived_at`/`archived_by` on the group - a timestamp, not a boolean and not an
-- enum, matching `group_members.left_at`, so it says when and who. **ARCHIVING IS ONE-WAY FROM THE
-- CLIENT: no un-archive RPC shipped, and this migration adds none.** `archive_group()` requires no
-- settled settlement: any owner can archive any group they own, at any time, once. Its whole precondition
-- list is signed in (`42501`), a real group id (`22004` for null, `P0255` for missing), the caller is the
-- owner (`42501`), and not already archived (`already_archived`, idempotent). The settled settlement is
-- not a precondition of archiving - it is the case where DELETE is refused with `P0254`, which is why the
-- product steers an owner here. The exit, not the entry. The route back is
-- an operator statement, not a feature: `UPDATE public.groups SET archived_at = NULL, archived_by =
-- NULL WHERE id = <group>` - see `docs/runbooks/group-archive-reversal.md`, which records what that
-- costs and what to write down. An earlier version of this header said the column "stays reversible",
-- which was true of the column and false of the product; a later reader would have looked for a button
-- that does not exist. An archived
-- group is READ-ONLY: every money, membership, invite and metadata writer refuses with P0256, and the
-- RPCs assert it in their own bodies while a BEFORE INSERT/UPDATE trigger on `expenses` and
-- `settlements` backstops them. Nothing is deleted and no row is rewritten: the settlement history, the
-- expenses and the activity log all stay exactly as they were, which is the point.
--
-- RLS IS NOT TOUCHED, deliberately. `groups_select` and `settlements_select_members` both go through
-- `was_member_of()`, which reads `group_members`. Filtering any SELECT policy by archive state would
-- take the archive page's own history away from the people entitled to read it. The active/archived
-- split lives in `my_group_balances()` (filters) and `my_archived_groups()` (returns the other half);
-- `get_group_details()` does NOT filter, because the read-only page reads through it.
--
-- THE FOUR PRODUCT DECISIONS THIS MIGRATION DOES NOT MAKE, each left visibly open:
--
--   1. UN-ARCHIVE. No RPC ships. Archive is one-way today. The column is reversible by a future
--      function with no schema change, and this is provisional - not a decision that archiving is
--      permanent.
--   2. INVITES ON ARCHIVE. Tokens and `group_invites` rows are not touched: archive does not revoke
--      them. Joining an archived group is refused by the writer assertion, so a live invite is inert
--      but not destroyed. Provisional: not revoked. If the answer is "revoke", it is one statement in
--      archive_group() and no schema change.
--   3. `profile_ids_sharing_group_with_me()`. Unchanged, so an archived group still counts toward the
--      shared-group privacy calculation. Provisional: it counts. Flagged here because that may
--      over-share, and it is a privacy call rather than a schema one.
--   4. `leave_group()`. Unchanged, so a member can still leave an archived group. Provisional: allowed,
--      because the alternative strands people in a group they cannot exit.
--
-- WHICH WRITERS ARE NOT GUARDED, named rather than implied. Six functions on main write to `groups`,
-- `expenses`, `settlements`, `group_members` or `group_invites` without an assertion:
-- `create_group`, `create_new_group` and `add_creator_to_group_members` (all three create the group
-- they write to, so there is nothing archived yet), `add_owner_to_group` (a trigger that runs in the
-- same statement as create_group), `delete_my_account` (anonymises profiles and clears membership,
-- friendships and notifications - it must work on an archived group, or a person could not leave) and
-- `leave_group` (same reason, and the fourth provisional decision above). Every other writer is guarded
-- in its body and backstopped by the trigger.
--
-- WHAT STILL WORKS ON AN ARCHIVED GROUP, on purpose: reading everything (group, balances, expenses,
-- settlements, activity), `leave_group()`, and account deletion. Account deletion does not touch
-- `expenses` or `settlements` - it anonymises `profiles` and clears `group_members`, `friendships` and
-- `notifications` - so the trigger below cannot block it.
--
-- ROLLBACK: supabase/rollback/20261226020000_group_archive.rollback.sql drops the triggers, the two
-- RPCs and the column, and restores the two replaced readers and `guard_group_delete()`.


-- ── the column ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.groups
  DROP CONSTRAINT IF EXISTS groups_archived_at_after_created,
  ADD CONSTRAINT groups_archived_at_after_created
    CHECK (archived_at IS NULL OR archived_at >= created_at);

-- ── the assertion every writer calls ──────────────────────────────────────────────────────────────
-- SECURITY DEFINER so a caller cannot be told "not archived" merely because RLS hides the row from
-- them; this answers a question about the group's state, not about the caller's right to see it.
CREATE OR REPLACE FUNCTION public.assert_group_active(_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_archived_at timestamptz;
BEGIN
  IF _group_id IS NULL THEN
    RETURN;  -- a NULL id is someone else's error to raise; the writers already check it
  END IF;

  SELECT archived_at INTO v_archived_at FROM public.groups WHERE id = _group_id;

  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This group is archived and cannot be changed'
      USING ERRCODE = 'P0256',
            DETAIL  = format('group_id=%s archived_at=%s', _group_id, v_archived_at),
            HINT    = 'An archived group is read-only. Its history stays readable; nothing can be added, edited, settled or invited.';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_group_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_group_active(uuid) TO authenticated;

-- ── archive ───────────────────────────────────────────────────────────────────────────────────────
-- Owner-only and idempotent. Returns the timestamp so a client does not have to re-read the group to
-- find out whether its own call was the one that archived it.
CREATE OR REPLACE FUNCTION public.archive_group(_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner_id uuid;
  v_archived timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone, and the two refusals are deliberately different: a missing id raises P0255, a group
  -- that exists and is not the caller's raises 42501. That is an existence oracle in the narrow sense -
  -- a caller learns whether an id they already hold is a real group - and it is the trade this file
  -- makes so the owner who mistyped sees "not found" rather than "not yours". (An earlier draft of this
  -- comment claimed the two answers were the same; they are not, and the comment was wrong.) Locked so
  -- two owners confirming at once cannot both log an archive.
  SELECT owner_id, archived_at INTO v_owner_id, v_archived
  FROM public.groups WHERE id = _group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = 'P0255',
      DETAIL = format('group_id=%s', _group_id);
  END IF;

  IF v_owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can archive it' USING ERRCODE = '42501';
  END IF;

  IF v_archived IS NOT NULL THEN
    RETURN jsonb_build_object('archived_at', v_archived, 'already_archived', true);
  END IF;

  UPDATE public.groups SET archived_at = now(), archived_by = v_uid WHERE id = _group_id
  RETURNING archived_at INTO v_archived;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (_group_id, v_uid, 'group_archived', jsonb_build_object('archived_at', v_archived));

  RETURN jsonb_build_object('archived_at', v_archived, 'already_archived', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.archive_group(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_group(uuid) TO authenticated;

-- ── the dead end becomes a sentence ──────────────────────────────────────────────────────────────
-- P0254 is the archive case; P0252 stays for the group that simply holds money and can still be
-- emptied. A pending settlement keeps P0252 because cancelling it is still a route out.
CREATE OR REPLACE FUNCTION public.guard_group_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expenses    bigint;
  v_settlements bigint;
  v_settled     bigint;
BEGIN
  SELECT count(*) INTO v_expenses    FROM public.expenses    WHERE group_id = OLD.id;
  SELECT count(*) INTO v_settlements FROM public.settlements WHERE group_id = OLD.id;
  -- #477: a settlement that has been approved or rejected can never be removed - the sender can no
  -- longer cancel it and no policy allows deleting it - so counting it as "still holds money" is the
  -- dead end #477 describes. Those groups are archived instead.
  SELECT count(*) INTO v_settled FROM public.settlements
  WHERE group_id = OLD.id AND status IN ('completed', 'rejected');

  IF v_settled > 0 THEN
    RAISE EXCEPTION 'This group has settled money and cannot be deleted'
      USING ERRCODE = 'P0254',
            DETAIL  = format('settled_settlements=%s expenses=%s settlements=%s', v_settled, v_expenses, v_settlements),
            HINT    = 'Archive it instead: public.archive_group(group_id). An archived group is read-only and keeps its financial history.';
  END IF;

  IF v_expenses > 0 OR v_settlements > 0 THEN
    RAISE EXCEPTION 'This group still holds money and cannot be deleted'
      USING ERRCODE = 'P0252',
            DETAIL  = format('expenses=%s settlements=%s', v_expenses, v_settlements),
            HINT    = 'Transfer ownership to another member and leave the group instead. A group can be deleted once it has no expenses and no settlements.';
  END IF;

  RETURN OLD;
END;
$function$;

-- ── the backstop ─────────────────────────────────────────────────────────────────────────────────
-- The RPCs assert in their own bodies; this is what catches a write that did not go through one. INSERT
-- and UPDATE only: DELETE is left alone so that a pending settlement can still be cancelled and an
-- expense removed on a group that is being archived for its settled history, and account deletion never
-- touches these tables.
CREATE OR REPLACE FUNCTION public.guard_archived_group_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.assert_group_active(NEW.group_id);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_expenses_group_archived ON public.expenses;
CREATE TRIGGER trg_expenses_group_archived
  BEFORE INSERT OR UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_archived_group_write();

DROP TRIGGER IF EXISTS trg_settlements_group_archived ON public.settlements;
CREATE TRIGGER trg_settlements_group_archived
  BEFORE INSERT OR UPDATE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_archived_group_write();

-- ── the two lists ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.my_group_balances()
 RETURNS TABLE(group_id uuid, user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric, currency text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- #477: the ACTIVE list. An archived group is read-only and is not a group you are working in, so it
  -- is filtered here and returned by my_archived_groups() instead. The filter is on this function, not
  -- on an RLS policy: history has to stay readable, and a policy that hid archived groups would take
  -- the archive page's own data with it.
  RETURN QUERY
  SELECT mine.id,
         gb.user_id,
         gb.display_name,
         gb.avatar_url,
         gb.total_paid,
         gb.total_owed,
         gb.net_balance,
         gb.currency
  FROM (
    SELECT g.id
    FROM public.groups g
    WHERE (g.owner_id = v_caller
       OR EXISTS (
         SELECT 1 FROM public.group_members gm
         WHERE gm.group_id = g.id AND gm.user_id = v_caller
       ))
      AND g.archived_at IS NULL
  ) mine
  CROSS JOIN LATERAL public.group_balances(mine.id) gb;
END;
$function$;
CREATE OR REPLACE FUNCTION public.my_archived_groups()
 RETURNS TABLE(group_id uuid, user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric, currency text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- #477: the ARCHIVED list - the same columns and the same balances, so the read-only page renders
  -- with the code the active list already uses. Same body as my_group_balances with the predicate
  -- inverted; if one changes the other must. An archived group is read-only and is not a group you are working in, so it
  -- is filtered here and returned by my_archived_groups() instead. The filter is on this function, not
  -- on an RLS policy: history has to stay readable, and a policy that hid archived groups would take
  -- the archive page's own data with it.
  RETURN QUERY
  SELECT mine.id,
         gb.user_id,
         gb.display_name,
         gb.avatar_url,
         gb.total_paid,
         gb.total_owed,
         gb.net_balance,
         gb.currency
  FROM (
    SELECT g.id
    FROM public.groups g
    WHERE (g.owner_id = v_caller
       OR EXISTS (
         SELECT 1 FROM public.group_members gm
         WHERE gm.group_id = g.id AND gm.user_id = v_caller
       ))
      AND g.archived_at IS NOT NULL
  ) mine
  CROSS JOIN LATERAL public.group_balances(mine.id) gb;
END;
$function$;

-- #477: a new function has no EXECUTE grant here - `20261211140000` revoked the default - so this is
-- not decoration. The test caught its absence as 42501 before the archive page could.
REVOKE ALL ON FUNCTION public.my_archived_groups() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_archived_groups() TO authenticated;
-- ── the readers that must not filter, and the one that must ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSON;
  v_is_owner BOOLEAN;
  v_invite JSON;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  -- Verify membership
  IF NOT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this group';
  END IF;

  -- #34: the invite metadata is owner-only. A member who is not the owner gets null and is expected to
  -- say the link is managed by the owner, rather than render an empty token.
  SELECT (owner_id = v_uid) INTO v_is_owner FROM public.groups WHERE id = p_group_id;
  IF v_is_owner IS TRUE THEN
    SELECT json_build_object(
             'active', count(*) > 0,
             'expires_at', max(expires_at)
           )
      INTO v_invite
    FROM public.group_invites
    WHERE group_id = p_group_id
      AND revoked_at IS NULL
      AND expires_at > now();
  END IF;

  SELECT json_build_object(
    'group', (
      SELECT row_to_json(g) FROM (
        -- #477: the archive state travels with the group so the page can render read-only without a
        -- second call, and so a client can tell an archived group from a deleted one.
        SELECT id, name, description, owner_id, currency, created_at, archived_at, archived_by
        FROM public.groups WHERE id = p_group_id
      ) g
    ),
    -- #34: the token itself never leaves the RPCs. The owner gets whether a live invite exists and
    -- when it dies; everyone else gets null. A plaintext token comes only from reset_group_invite_token.
    'invite', v_invite,
    'members', (
      SELECT COALESCE(json_agg(row_to_json(m)), '[]'::json) FROM (
        SELECT
          gm.user_id as id,
          p.username,
          p.full_name,
          p.display_name,
          p.avatar_url,
          json_build_object(
            'username', p.username,
            'full_name', p.full_name,
            'display_name', p.display_name,
            'avatar_url', p.avatar_url
          ) as profiles
        FROM group_members gm
        JOIN profiles p ON p.id = gm.user_id
        WHERE gm.group_id = p_group_id AND gm.left_at IS NULL
        ORDER BY gm.joined_at ASC
      ) m
    ),
    -- Additive: `members` stays the active member list the app already renders, and former members
    -- arrive beside it so a departed member who still has a balance is visible rather than dropped.
    'former_members', (
      SELECT COALESCE(json_agg(row_to_json(fm) ORDER BY fm.left_at ASC), '[]'::json) FROM (
        SELECT
          gm.user_id as id,
          p.username,
          p.full_name,
          p.display_name,
          p.avatar_url,
          gm.left_at
        FROM group_members gm
        JOIN profiles p ON p.id = gm.user_id
        WHERE gm.group_id = p_group_id AND gm.left_at IS NOT NULL
      ) fm
    ),
    'expenses', (
      SELECT COALESCE(json_agg(row_to_json(e_row)), '[]'::json) FROM (
        SELECT
          e.id, e.name, e.amount, e.created_at, e.paid_by, e.split_type, e.category, -- ← ADDED e.category HERE
          e.currency, -- #619: the row's own currency, so the export and the analysis read it per row
          json_build_object(
            'full_name', COALESCE(p.full_name, ''),
            'username', COALESCE(p.username, ''),
            'display_name', COALESCE(p.display_name, ''),
            'avatar_url', COALESCE(p.avatar_url, '')
          ) as profiles,
          (
            SELECT COALESCE(json_agg(json_build_object(
              'user_id', es.user_id,
              'amount', es.amount,
              'id', es.id,
              'percentage', es.percentage,
              'shares', es.shares,
              'profiles', json_build_object(
                'full_name', COALESCE(sp.full_name, ''),
                'display_name', COALESCE(sp.display_name, ''),
                'avatar_url', COALESCE(sp.avatar_url, '')
              )
            )), '[]'::json)
            FROM expense_splits es
            JOIN profiles sp ON sp.id = es.user_id
            WHERE es.expense_id = e.id
          ) as expense_splits
        FROM expenses e
        JOIN profiles p ON p.id = e.paid_by
        WHERE e.group_id = p_group_id
        ORDER BY e.created_at DESC
        LIMIT 50
      ) e_row
    ),
    'balances', (
      SELECT COALESCE(json_agg(row_to_json(b)), '[]'::json)
      FROM get_group_balances(p_group_id) b
    ),
    -- Additive: the same definition, every currency, so the group page and the PDF can render one
    -- block per currency without another migration. 'balances' above keeps its old shape and its old
    -- single-currency meaning.
    'balances_by_currency', (
      SELECT COALESCE(json_agg(
               json_build_object(
                 'user_id', b.user_id,
                 'display_name', b.display_name,
                 'avatar_url', b.avatar_url,
                 'total_paid', b.total_paid,
                 'total_owed', b.total_owed,
                 'net_balance', b.net_balance,
                 'currency', b.currency
               ) ORDER BY b.currency, b.user_id
             ), '[]'::json)
      FROM public.group_balances(p_group_id) b
    ),
    'pending_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'pending'
        ORDER BY s.created_at DESC
      ) s
    ),
    'completed_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'completed'
        ORDER BY s.created_at DESC
        LIMIT 20
      ) s
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;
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
    'other_currency_balances', COALESCE(oc.balances, '[]'::json)
  ) ORDER BY ug.created_at DESC), '[]'::json)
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
  ) oc ON true;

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
-- ── the writers ────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.add_expense_custom_split(_group_id uuid, _name text, _amount numeric, _splits jsonb, _split_type text, _paid_by uuid, _category text DEFAULT 'other'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$DECLARE
  v_expense_id UUID;
  v_current_user UUID;
  v_paid_by_is_member BOOLEAN;
  v_caller_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  PERFORM public.assert_group_active(_group_id);


  -- ✅ FIX 1: Verify the CALLER is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = v_current_user AND left_at IS NULL
) INTO v_caller_is_member;

  IF NOT v_caller_is_member THEN
    RAISE EXCEPTION 'You are not a member of this group';
  END IF;

  -- ✅ FIX 2: Verify _paid_by is ALSO a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = _paid_by AND left_at IS NULL
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- ✅ FIX 3: Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- #35: exact, with no tolerance. The allocator hands whole minor units that sum to the amount,
  -- so a gap here is a real cent going missing rather than arithmetic noise.
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF v_split_total <> _amount THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
      v_split_total, _amount;
  END IF;


  -- RFC #1: percentages, when carried, must total exactly 100.00. The 0.5-point allowance the app
  -- used to apply is gone with the amount tolerance.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_splits) s WHERE s.value ? 'percentage'
  ) THEN
    IF (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
        FROM jsonb_array_elements(_splits)) <> 100 THEN
      RAISE EXCEPTION 'Split percentages must total exactly 100, got %',
        (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
         FROM jsonb_array_elements(_splits));
    END IF;
  END IF;

  -- ✅ FIX 5: Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = _group_id
        AND gm.user_id = (s.value->>'user_id')::UUID
        AND gm.left_at IS NULL
)
) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  INSERT INTO public.expenses (group_id, paid_by, created_by, name, amount, split_type, category)
  VALUES (_group_id, _paid_by, v_current_user, _name, _amount, _split_type::public.split_type, _category::public.expense_category)
RETURNING id INTO v_expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount, percentage, shares)
  SELECT v_expense_id,
         (value->>'user_id')::UUID,
         (value->>'amount')::NUMERIC,
         (value->>'percentage')::NUMERIC,
         (value->>'shares')::INTEGER
  FROM jsonb_array_elements(_splits);

  RETURN v_expense_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.edit_expense_custom_split(_expense_id uuid, _name text, _amount numeric, _paid_by uuid, _splits jsonb, _split_type text, _category text DEFAULT 'other'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_current_user UUID;
  v_group_id UUID;
  v_created_by UUID;
  v_paid_by_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get expense info and verify it exists
  SELECT e.created_by, e.group_id
  INTO v_created_by, v_group_id
  FROM public.expenses e
  WHERE e.id = _expense_id;

  PERFORM public.assert_group_active(v_group_id);


  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  -- The caller must still be an active member (#90 review): a departed member could otherwise keep
  -- editing an expense they created and move everyone else's balances from outside the group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = v_current_user AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
  END IF;

  -- Only the creator or the group owner can edit
  IF v_current_user != v_created_by AND NOT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = v_group_id AND owner_id = v_current_user
  ) THEN
    RAISE EXCEPTION 'You do not have permission to edit this expense';
  END IF;

  -- Verify _paid_by is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = _paid_by AND left_at IS NULL
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- #35: exact, with no tolerance. See add_expense_custom_split.
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF v_split_total <> _amount THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
    v_split_total, _amount;
  END IF;


  -- RFC #1: percentages, when carried, must total exactly 100.00. The 0.5-point allowance the app
  -- used to apply is gone with the amount tolerance.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_splits) s WHERE s.value ? 'percentage'
  ) THEN
    IF (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
        FROM jsonb_array_elements(_splits)) <> 100 THEN
      RAISE EXCEPTION 'Split percentages must total exactly 100, got %',
        (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
         FROM jsonb_array_elements(_splits));
    END IF;
  END IF;

  -- Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = v_group_id
      AND gm.user_id = (s.value->>'user_id')::UUID
      AND gm.left_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  -- All checks passed — apply the update
  UPDATE public.expenses
  SET
    name = _name,
    amount = _amount,
    paid_by = _paid_by,
    split_type = _split_type::public.split_type,
    category = _category::public.expense_category,
    updated_at = now()
  WHERE id = _expense_id;

  DELETE FROM public.expense_splits WHERE expense_id = _expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount, percentage, shares)
  SELECT
    _expense_id,
    (value->>'user_id')::UUID,
    (value->>'amount')::NUMERIC,
    (value->>'percentage')::NUMERIC,
    (value->>'shares')::INTEGER
  FROM jsonb_array_elements(_splits);

END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_expense(_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller     UUID := auth.uid();
    v_created_by UUID;
    v_owner_id   UUID;
    v_group_id   UUID;
BEGIN
    -- #10: without this guard a NULL auth.uid() makes the permission check below NULL, and plpgsql
    -- treats NULL as false, so the check is skipped entirely.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id, e.group_id INTO v_created_by, v_owner_id, v_group_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المصروف غير موجود.' USING ERRCODE = 'P0002';
    END IF;
  PERFORM public.assert_group_active(v_group_id);


    -- #90 review: deleting an expense is a money write, so it needs the same active-membership test
    -- the other write paths have. Without it a member who left could delete the expense they created
    -- and erase the debt with it, which is the finding this PR exists to close, reached another way.
    IF NOT EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = v_group_id AND user_id = v_caller AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
    END IF;

    -- التحقق من الصلاحيات
    -- IS DISTINCT FROM keeps this NULL-safe: a NULL created_by or owner_id must deny, not pass.
    IF v_caller IS DISTINCT FROM v_created_by AND v_caller IS DISTINCT FROM v_owner_id THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا المصروف.' USING ERRCODE = '42501';
    END IF;

    -- حذف التقسيمات أولاً ثم حذف المصروف
    DELETE FROM public.expense_splits WHERE expense_id = _expense_id;
    DELETE FROM public.expenses WHERE id = _expense_id;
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
  PERFORM public.assert_group_active(_group_id);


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
  PERFORM public.assert_group_active(v_settlement.group_id);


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
 SET search_path TO 'public', 'pg_temp'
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
  PERFORM public.assert_group_active(v_settlement.group_id);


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

CREATE OR REPLACE FUNCTION public.change_group_currency(_group_id uuid, _currency text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_code    text := upper(btrim(coalesce(_currency, '')));
  v_group   RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;
  PERFORM public.assert_group_active(_group_id);


  -- By id alone so "not there" and "not yours" give the same answer: a stranger learns nothing about
  -- which group ids exist.
  SELECT id, owner_id, currency INTO v_group
  FROM public.groups WHERE id = _group_id
  FOR UPDATE;

  IF NOT FOUND OR v_group.owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can change its currency' USING ERRCODE = '42501';
  END IF;

  IF v_code = '' THEN
    RAISE EXCEPTION 'Unsupported currency.';
  END IF;

  IF v_code = v_group.currency THEN
    RETURN;  -- nothing to do, and nothing to log
  END IF;

  -- The guard trigger does the refusing: the allow list and the money check live there so a direct
  -- UPDATE is held to the same rule. This statement carries the permission, the lock and the record.
  UPDATE public.groups SET currency = v_code WHERE id = _group_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'group_updated',
    jsonb_build_object('field', 'currency', 'from', v_group.currency, 'to', v_code)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_group_description(_group_id uuid, _description text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The one number, in one place, and it is the same 500 as `create_group`, `createGroupSchema` and
  -- the `group_description_length` CHECK. Changing it is a four-place change and this is one of them.
  c_description_max CONSTANT integer := 500;
  v_uid         uuid := auth.uid();
  v_description text := nullif(public.ecmascript_trim(_description), '');
  v_group       RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone so "not there" and "not yours" give the same answer, the way `change_group_currency`
  -- does it. The lock is what makes the `from` value this writes into `activity_log` true under two
  -- concurrent updates of the same group.
  SELECT id, owner_id, description INTO v_group
  FROM public.groups WHERE id = _group_id
  FOR UPDATE;
  PERFORM public.assert_group_active(_group_id);


  IF NOT FOUND OR v_group.owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can change its description' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_description) > c_description_max THEN
    RAISE EXCEPTION 'Group description is too long.'
      USING ERRCODE = '23514',
            DETAIL = format('the limit is %s characters, this description is %s',
                            c_description_max, char_length(v_description)),
            HINT = 'Trim the description, or clear it by passing an empty value.';
  END IF;

  -- Nothing to do, and nothing to log: an update that stores what is already there is not a change,
  -- and a log row for it would make the history read as more activity than there was.
  IF v_description IS NOT DISTINCT FROM v_group.description THEN
    RETURN;
  END IF;

  UPDATE public.groups SET description = v_description WHERE id = _group_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'group_updated',
    jsonb_build_object('field', 'description', 'from', v_group.description, 'to', v_description)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_member_to_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller_id UUID := auth.uid();
BEGIN
    -- ── Guard 1: Caller must be authenticated ──
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- ── Guard 2: Cannot add yourself ──
    IF _user_id = v_caller_id THEN
        RAISE EXCEPTION 'You cannot add yourself to the group.';
    END IF;
  PERFORM public.assert_group_active(_group_id);


    -- ── Guard 3: Only the group OWNER can add members ──
    IF NOT EXISTS (
        SELECT 1 FROM public.groups
        WHERE id = _group_id
          AND owner_id = v_caller_id
    ) THEN
        RAISE EXCEPTION 'Only the group owner can add members.';
    END IF;

    -- ── Guard 4: Target user must exist ──
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = _user_id
    ) THEN
        RAISE EXCEPTION 'User not found.';
    END IF;

    -- ── Guard 5: Target account must not be deleted (#250) ──
    -- A departed member may come back; a deleted one may not, whatever row they left behind.
    PERFORM public.assert_account_not_deleted(_user_id, 'add_member_to_group');

    -- ── Guard 6: Target user must be a FRIEND of the caller ──
    IF NOT EXISTS (
        SELECT 1 FROM public.friendships
        WHERE status = 'accepted'
          AND (
            (requester_id = v_caller_id AND receiver_id = _user_id)
            OR
            (receiver_id = v_caller_id AND requester_id = _user_id)
          )
    ) THEN
        RAISE EXCEPTION 'You can only add your friends to the group.';
    END IF;

    -- ── Guard 7: Target must not already be an active member ──
    IF EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id
          AND user_id = _user_id
          AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User is already a member of this group.';
    END IF;

    -- ── All checks passed — add the member, reusing a row they left behind ──
    UPDATE public.group_members
    SET left_at = NULL, joined_at = now(), role = 'member'
    WHERE group_id = _group_id AND user_id = _user_id AND left_at IS NOT NULL;

    IF NOT FOUND THEN
        INSERT INTO public.group_members (group_id, user_id, role)
        VALUES (_group_id, _user_id, 'member');
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_member_from_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller   UUID := auth.uid();
    v_is_owner BOOLEAN;
    v_is_self  BOOLEAN;
BEGIN
    -- #11: without this, a NULL auth.uid() turns the check below into NULL, which plpgsql treats as
    -- false, so the check is skipped and the DELETE still runs.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- A NULL argument falls through the same way: no row matches, nothing is deleted, and the caller
    -- is told it worked.
    IF _group_id IS NULL OR _user_id IS NULL THEN
        RAISE EXCEPTION 'Invalid member or group id' USING ERRCODE = '22004';
    END IF;
  PERFORM public.assert_group_active(_group_id);


    -- Both of these are non-null now, so `v_is_owner OR v_is_self` cannot evaluate to NULL.
    v_is_owner := EXISTS (
        SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = v_caller
    );
    v_is_self := (_user_id = v_caller);

    -- التأكد من أن الشخص الذي يحذف هو المالك، أو أن العضو يغادر بنفسه
    IF NOT (v_is_owner OR v_is_self) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا العضو.' USING ERRCODE = '42501';
    END IF;

    -- منع المالك من حذف نفسه (يجب أن ينقل الملكية أو يحذف المجموعة بالكامل)
    IF EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = _user_id) THEN
        RAISE EXCEPTION 'لا يمكن لمالك المجموعة المغادرة. قم بحذف المجموعة بدلاً من ذلك.' USING ERRCODE = '42501';
    END IF;

    -- Soft removal (#90): the membership row stays with left_at set, so a member who still owes money
    -- stays in the group's balances and can still settle. Deleting the row is what made the debt vanish.
    UPDATE public.group_members
    SET left_at = now()
    WHERE group_id = _group_id AND user_id = _user_id AND left_at IS NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_group_invite_token(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner_id uuid;
  v_token    uuid := gen_random_uuid();
  v_expires  timestamptz := now() + interval '7 days';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- FOR UPDATE, not a plain read: the revoke-then-insert below is only one invite per group if two
  -- callers cannot both pass this line at once. Without the lock, two overlapping mints each see no
  -- live row to revoke and both insert, leaving two live invites and a token that stays valid for its
  -- full 7 days after the owner was told it was replaced. Same shape as the transfer in #264.
  SELECT owner_id INTO v_owner_id FROM public.groups WHERE id = p_group_id FOR UPDATE;
  PERFORM public.assert_group_active(p_group_id);


  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = '42501';
  END IF;

  IF v_owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can reset the invite token' USING ERRCODE = '42501';
  END IF;

  -- One live invite per group: minting replaces whatever was live, so a link handed out earlier dies
  -- with the mint that follows it.
  UPDATE public.group_invites
     SET revoked_at = now()
   WHERE group_id = p_group_id
     AND revoked_at IS NULL
     AND expires_at > now();

  INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
  VALUES (p_group_id, sha256(convert_to(v_token::text, 'utf8')), v_uid, v_expires);

  RETURN json_build_object('token', v_token::text, 'expires_at', v_expires);
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_group_invite(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner_id uuid;
  v_revoked  integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- The same lock as the mint, for the other half of the same race: a revoke that runs beside a mint
  -- must not report success while the mint's row is still live.
  SELECT owner_id INTO v_owner_id FROM public.groups WHERE id = p_group_id FOR UPDATE;
  PERFORM public.assert_group_active(p_group_id);


  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = '42501';
  END IF;

  IF v_owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can revoke the invite link' USING ERRCODE = '42501';
  END IF;

  UPDATE public.group_invites
     SET revoked_at = now()
   WHERE group_id = p_group_id
     AND revoked_at IS NULL
     AND expires_at > now();

  GET DIAGNOSTICS v_revoked = ROW_COUNT;

  RETURN json_build_object('revoked', v_revoked);
END;
$function$;

CREATE OR REPLACE FUNCTION public.join_group_securely(p_group_id uuid, p_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- #34: the token is compared by hash against a live invite row. Unknown, expired and revoked all
  -- give the same sentence, so this cannot be used to tell a stale link from a wrong one.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_invites
    WHERE group_id = p_group_id
      AND token_hash = sha256(convert_to(p_token::text, 'utf8'))
      AND revoked_at IS NULL
      AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Invalid or expired invite link.';
  END IF;

  -- #250: a deleted account may hold a valid token until it expires, so the token is not the only
  -- thing to check. Refused before the membership is touched, and after the token check so an invalid
  -- link still reports as an invalid link.
  PERFORM public.assert_account_not_deleted(auth.uid(), 'join_group_securely');
  PERFORM public.assert_group_active(p_group_id);


  -- Check not already an active member
  IF EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are already a member of this group.';
  END IF;

  -- Rejoining reuses the row the member left behind rather than inserting a second one: the unique
  -- (group_id, user_id) constraint stays, and the history of the earlier membership is not lost.
  UPDATE public.group_members
  SET left_at = NULL, joined_at = now(), role = 'member'
  WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NOT NULL;

  IF NOT FOUND THEN
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES (p_group_id, auth.uid(), 'member');
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_group_ownership(p_group_id uuid, p_new_owner_id uuid)
 RETURNS TABLE(group_id uuid, new_owner_id uuid, new_owner_username text, new_owner_display_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller      uuid := auth.uid();
  v_old_owner   uuid;
  v_old_username text;
  v_old_display  text;
  v_new_username text;
  v_new_display  text;
BEGIN
  -- 1. Not signed in reads the same as "no such group", so the function is not an existence oracle.
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'NO_SUCH_GROUP' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_group_active(p_group_id);


  -- 2. Lock the group row first: two owners confirming at once must not both win.
  SELECT g.owner_id INTO v_old_owner
    FROM public.groups g
   WHERE g.id = p_group_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NO_SUCH_GROUP' USING ERRCODE = '42501',
      DETAIL = format('{"group_id":"%s"}', p_group_id);
  END IF;

  IF v_old_owner <> v_caller THEN
    RAISE EXCEPTION 'NOT_GROUP_OWNER' USING ERRCODE = '42501',
      DETAIL = format('{"group_id":"%s","caller":"%s"}', p_group_id, v_caller);
  END IF;

  IF p_new_owner_id = v_caller THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_SELF' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s"}', p_group_id);
  END IF;

  -- 3. The target's account must not be deleted or anonymised.
  IF EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_new_owner_id AND p.deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_DELETED_ACCOUNT' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s","user_id":"%s"}', p_group_id, p_new_owner_id);
  END IF;

  -- 4. The target must be an active member right now. Locked, so a departure cannot slip in between
  --    this check and the write below.
  PERFORM 1
     FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = p_new_owner_id
      AND gm.left_at IS NULL
      FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_NON_MEMBER' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s","user_id":"%s"}', p_group_id, p_new_owner_id);
  END IF;

  SELECT p.username, p.display_name INTO v_new_username, v_new_display
    FROM public.profiles p
   WHERE p.id = p_new_owner_id;

  -- The old owner's identity is read here, before the demotion, so the row names both sides without a
  -- later lookup: once they leave the group their profile may not be readable to the remaining members,
  -- and a row that only carries an id cannot say "from <name>".
  SELECT p.username, p.display_name INTO v_old_username, v_old_display
    FROM public.profiles p
   WHERE p.id = v_caller;

  -- 5. The transfer itself. All three writes commit or none do.
  UPDATE public.groups
     SET owner_id = p_new_owner_id
   WHERE id = p_group_id;

  -- Qualified through an alias: the OUT parameter names are the function's return columns, and a bare
  -- `group_id` in here would be ambiguous between the column and the parameter.
  UPDATE public.group_members gm
     SET role = 'owner'
   WHERE gm.group_id = p_group_id
     AND gm.user_id = p_new_owner_id
     AND gm.left_at IS NULL;

  -- The old owner becomes an ordinary member at once: that is what releases CANNOT_DELETE_OWNS_GROUPS
  -- for them, and it keeps the group at exactly one owner.
  UPDATE public.group_members gm
     SET role = 'member'
   WHERE gm.group_id = p_group_id
     AND gm.user_id = v_caller
     AND gm.role = 'owner'
     AND gm.left_at IS NULL;

  -- 6. The record the whole group can see. No notification is written or implied.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    p_group_id,
    v_caller,
    'ownership_transferred',
    jsonb_build_object(
      'old_owner_id', v_caller,
      'old_owner_username', v_old_username,
      'old_owner_display_name', v_old_display,
      'new_owner_id', p_new_owner_id,
      'new_owner_username', v_new_username,
      'new_owner_display_name', v_new_display
    )
  );

  RETURN QUERY SELECT p_group_id, p_new_owner_id, v_new_username, v_new_display;
END;
$function$;
