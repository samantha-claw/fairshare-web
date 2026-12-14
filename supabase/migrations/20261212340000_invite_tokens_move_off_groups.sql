-- [DB] #34: invite tokens move off public.groups into public.group_invites, hashed and expiring.
--
-- THE PROBLEM. `groups.invite_token` was a plain uuid that never expired, readable by every member:
-- `authenticated` holds table-level SELECT on public.groups and the groups_select policy covers any
-- current or former member, so the token could be read straight from the table without going through
-- any RPC at all. get_group_details also handed it to every member, and a token in a query string
-- lands in access logs, browser history and Referer headers.
--
-- WHAT REPLACES IT.
--   * public.group_invites: one row per minted invite. The token is stored as a sha256 hash, with
--     expires_at and revoked_at. RLS is on with no policies and no client grants, so the table is
--     reachable only through the SECURITY DEFINER RPCs below. A database read yields no usable invite.
--   * reset_group_invite_token(p_group_id) -> json {token, expires_at}. Owner only. Revokes the
--     group's live invites and mints one. The only place a plaintext token is ever returned.
--   * revoke_group_invite(p_group_id) -> json {revoked}. Owner only. Kills the live link without
--     minting a new one.
--   * get_group_details: `group.invite_token` is gone. A top-level `invite` object carries
--     {active, expires_at} for the owner and null for anyone else. It never carries a token.
--   * get_group_preview_with_token and join_group_securely: accept only a live invite - not revoked,
--     not expired. Their signatures and the preview's return columns are unchanged.
--
-- CUTOVER: clean, no grandfathering. [LEAD] ruled this on 2026-12-14 20:03 EET under standing
-- delegation: this is a Dev-only deployment with no live public users, so invite links in circulation
-- stopping at deploy costs nothing, and the old long-lived values must not survive. Every existing
-- invite link stops working when this file applies. Owners mint fresh links. The column is dropped, so
-- the old values are gone rather than merely unused.
--
-- WHAT AN OWNER SEES DIFFERENTLY. Until now the group page showed a working invite link as soon as it
-- loaded, because the token was a column value every member could read. After this migration the page
-- cannot show a live link on load: the plaintext is returned exactly once, by the mint. So an owner
-- opens the page and finds an option to CREATE a link rather than a link already waiting, and creating
-- one invalidates the previous link - a second create, or a create after a revoke, is what makes an old
-- link stop working. That is a change in what the owner experiences, not an implementation detail, and
-- the app half (#270) is what presents it.
--
-- TOKEN FORMAT is unchanged: a uuid. `p_token uuid` signatures stay as they are, and so does the app's
-- uuid assumption in lib/join/invite-link.ts. What changes is that only the hash is stored.
--
-- LIFETIME: 7 days from mint, set once in reset_group_invite_token below.
--
-- THE HASH is pg_catalog's built-in sha256(), available since PG 14. It needs no extension and no
-- `extensions` schema in the pinned search_path - do not "fix" that by adding one.
--
-- THE COMPARISON is ordinary bytea equality against a unique index, not constant-time. With a 122-bit
-- random token that is not a practical attack: the comparison is over a hash of the secret, not the
-- secret, and a timing signal would have to survive the index probe.

-- The invites --------------------------------------------------------------------------------------

CREATE TABLE public.group_invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  created_by  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);

-- The only lookup the RPCs make: live invites for one group.
CREATE INDEX group_invites_live_idx
  ON public.group_invites (group_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.group_invites ENABLE ROW LEVEL SECURITY;

-- No policies, and no client privileges: the RPCs are SECURITY DEFINER and run as the owner. This is
-- deliberate - a policy here would be a second place to get the rule wrong, and there is no client
-- read of this table that is safe.
REVOKE ALL ON TABLE public.group_invites FROM PUBLIC, anon, authenticated;

-- Mint and revoke ----------------------------------------------------------------------------------

-- The return type changes from text to json, so the function is dropped and recreated; grants are
-- restated below, since DROP discards them.
DROP FUNCTION IF EXISTS public.reset_group_invite_token(uuid);

CREATE FUNCTION public.reset_group_invite_token(p_group_id uuid)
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

CREATE FUNCTION public.revoke_group_invite(p_group_id uuid)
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

REVOKE ALL ON FUNCTION public.reset_group_invite_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_group_invite_token(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.revoke_group_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_group_invite(uuid) TO authenticated;

-- The two readers that accepted a token ------------------------------------------------------------

-- Same signature and same return columns; only the check behind it changes.
CREATE OR REPLACE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
 RETURNS TABLE(
   id uuid,
   name text,
   currency text,
   owner_id uuid,
   owner_display_name text,
   owner_avatar_url text
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id,
         p.display_name, p.avatar_url
  FROM public.groups g
  LEFT JOIN public.profiles p ON p.id = g.owner_id
  WHERE g.id = p_group_id
    AND EXISTS (
      SELECT 1
      FROM public.group_invites gi
      WHERE gi.group_id = g.id
        AND gi.token_hash = sha256(convert_to(p_token::text, 'utf8'))
        AND gi.revoked_at IS NULL
        AND gi.expires_at > now()
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite token';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_group_preview_with_token(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_preview_with_token(uuid, uuid) TO authenticated, service_role;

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

REVOKE ALL ON FUNCTION public.join_group_securely(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_group_securely(uuid, uuid) TO authenticated;

-- get_group_details, with the token removed and the owner-only invite metadata added ---------------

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


REVOKE ALL ON FUNCTION public.get_group_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_details(uuid) TO authenticated, service_role;

-- The old storage goes -----------------------------------------------------------------------------

-- The index first: it is on the column being dropped, and leaving it would make the drop fail.
DROP INDEX IF EXISTS public.idx_groups_invite_token;

-- Nothing reads this column any more - every function above is rewritten - so the values do not
-- survive the cutover.
ALTER TABLE public.groups DROP COLUMN invite_token;
