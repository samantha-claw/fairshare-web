-- [DB] #619: `get_group_details` returns each expense's own currency.
--
-- WHAT IS WRONG TODAY. The function's `expenses` array carries id, name, amount, created_at, paid_by,
-- split_type, category and the payer's profile, and no `currency`. The export and the analysis tab
-- therefore read every row with the group's currency, so a row recorded in another currency is read
-- with the group's exponent (a JPY row is a hundredfold high) and written out under the group's code.
-- `expenses.currency` has existed since the baseline and is per row, so the column the callers need is
-- already there; this file only stops the function from withholding it.
--
-- A FUNCTION REPLACEMENT, NOT A TABLE CHANGE. The body below is the definition that is live on Dev,
-- captured with pg_get_functiondef before writing this file: 7,006 bytes, sha256
-- 781d7e2deb484f2eeeb1353e42692cbd91465c41bca67f8893161336109de8ab. It is byte-identical to the block
-- in `20261212340000_invite_tokens_move_off_groups.sql`, which is the migration that last wrote it, so
-- the text here is the repository's own and not a re-typing.
--
-- THE CHANGE IS ONE LINE. `e.currency` is added to the expenses subquery's select list and nothing
-- else is touched: not the field order, not the `ORDER BY e.created_at DESC`, not the LIMIT 50, not a
-- cast, not a coalesce, not the profiles sub-object, not the splits sub-object, not the
-- `balances_by_currency` block, not the member list. `CREATE OR REPLACE FUNCTION` rewrites the whole
-- body, so the risk in a file like this is everything the rewrite could quietly change; the proof is
-- the diff between this file's function body and the captured one, which is exactly one added line.
--
-- ADDITIVE FOR EVERY CONSUMER. `row_to_json` gains one key per expense element. Nothing is removed,
-- renamed or reordered, and no value changes type. Every consumer reads these objects by key, so the
-- only shapes that could break are a positional parse of the JSON or a whole-object equality check,
-- and both were looked for rather than assumed.
--
-- ROLLBACK. `supabase/rollback/20261225010000_group_details_expense_currency.rollback.sql` restores the
-- captured definition verbatim. No data is touched by either direction: this file writes no row.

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
        SELECT id, name, description, owner_id, currency, created_at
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
