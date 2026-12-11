-- [DB] #13: every function in public is executable by PUBLIC, so anon can call all 46 over RPC.
--
-- PostgreSQL grants EXECUTE to PUBLIC on a new function by default, and the baseline carries no
-- REVOKE, so `anon` (the key that ships in the browser) can call every RPC in this schema,
-- including the ones that mutate money and the ones that take a user id. This migration removes
-- that default and grants EXECUTE back only where it is used.
--
-- Two rules, and the guard at the end enforces both:
--   1. anon and PUBLIC get EXECUTE on nothing.
--   2. authenticated gets EXECUTE on the functions the app actually calls, plus the two helpers
--      that RLS policies call. Nothing else.

-- Supabase's own setup adds explicit grants to anon, authenticated and service_role through
-- ALTER DEFAULT PRIVILEGES, so on a fresh stack these functions carry an ACL of their own and
-- revoking PUBLIC alone would leave authenticated able to execute all 46. Revoke from every role
-- that has no business calling them, then grant back below.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;

-- Future functions must not inherit EXECUTE either, or a later migration silently reopens this hole.
-- Two statements, because the two defaults have different sources:
--   * the per-schema grants Supabase installs for anon/authenticated are ordinary default ACL
--     entries and are revoked per schema;
--   * EXECUTE to PUBLIC on a new function is PostgreSQL's built-in default and can only be removed
--     globally, since per-schema defaults are added to the global ones rather than replacing them.
-- service_role keeps its default on purpose: it is the server-side key.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- The app's RPC call sites (app/, components/, hooks/, lib/), verified against the source rather
-- than the function list:
--   accept_friend_request            hooks/use-friends.ts
--   add_expense_custom_split         hooks/group/use-group-expenses.ts (name chosen at runtime)
--   add_member_to_group              hooks/group/use-group-members.ts
--   delete_expense                   hooks/group/use-group-expenses.ts
--   delete_my_account                app/[locale]/dashboard/profile
--   edit_expense_custom_split        hooks/group/use-group-expenses.ts (name chosen at runtime)
--   get_dashboard_data               hooks/use-dashboard.ts
--   get_friends_to_invite            hooks/group/use-group-members.ts
--   get_group_details                hooks/group/use-group-data.ts
--   get_group_preview_with_token     components/modals/join-group-confirm-modal.tsx
--   get_incoming_friend_requests     hooks/use-friends.ts
--   get_my_friends                   hooks/use-friends.ts
--   join_group_securely              components/modals/join-group-confirm-modal.tsx
--   remove_member_from_group         hooks/group/use-group-members.ts
--   reset_group_invite_token         app/[locale]/dashboard/groups/[id]/page.tsx
--   respond_to_settlement            hooks/group/use-group-settlements.ts
--   search_users_by_username         hooks/use-friends.ts
--   send_friend_request              hooks/use-friends.ts
GRANT EXECUTE ON FUNCTION public.accept_friend_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_expense_custom_split(uuid, text, numeric, jsonb, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_member_to_group(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_expense(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_expense_custom_split(uuid, text, numeric, uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_data() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_friends_to_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_details(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_preview_with_token(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_incoming_friend_requests() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_friends() TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_group_securely(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_member_from_group(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_group_invite_token(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_settlement(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_users_by_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_friend_request(text) TO authenticated;

-- RLS policies call these two as the querying user, so authenticated needs EXECUTE on them or every
-- policy that uses them starts failing with "permission denied for function".
GRANT EXECUTE ON FUNCTION public.is_member_of(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_owner_of(uuid) TO authenticated;

-- service_role is the server-side key. PostgREST may call any RPC with it, and server code is not a
-- browser caller, so it keeps EXECUTE on the whole schema rather than a list that would have to be
-- maintained.
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Guard: runs on every apply, so the CI Migrations job and the Dev apply fail instead of quietly
-- leaving a hole. It checks all three rules, including the one that stops a future blanket grant to
-- authenticated from passing unnoticed.
DO $$
DECLARE
  v_fn        record;
  v_granted   text[] := ARRAY[
    'accept_friend_request', 'add_expense_custom_split', 'add_member_to_group', 'delete_expense',
    'delete_my_account', 'edit_expense_custom_split', 'get_dashboard_data', 'get_friends_to_invite',
    'get_group_details', 'get_group_preview_with_token', 'get_incoming_friend_requests',
    'get_my_friends', 'join_group_securely', 'remove_member_from_group', 'reset_group_invite_token',
    'respond_to_settlement', 'search_users_by_username', 'send_friend_request',
    'is_member_of', 'is_owner_of'
  ];
  v_public    boolean;
  v_anon      boolean;
  v_auth      boolean;
BEGIN
  -- Default privileges: a function created by this role must not be born executable by PUBLIC,
  -- anon or authenticated. Only entries whose owner is the role running migrations are checked,
  -- and only for schema public: those are the ones that apply to the functions later migrations
  -- create. Other schemas carry their own defaults (storage grants anon EXECUTE on functions there)
  -- and are out of scope for this issue. Supabase's own
  -- supabase_admin entries govern objects that role creates and cannot be changed from here
  -- (postgres is neither its member nor a superuser on Dev).
  --
  -- The global entry needs an existence test as well as an absence test. PostgreSQL's built-in
  -- default for functions is EXECUTE to PUBLIC, and "ALTER DEFAULT PRIVILEGES ... GRANT EXECUTE ON
  -- FUNCTIONS TO PUBLIC" does not record a grantee: it deletes the entry, which returns the
  -- database to the built-in default. So "no entry" is the dangerous state, not the safe one.
  IF NOT EXISTS (
    SELECT 1 FROM pg_default_acl d
    WHERE d.defaclobjtype = 'f'
      AND d.defaclnamespace = 0
      AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND NOT EXISTS (
        SELECT 1 FROM aclexplode(d.defaclacl) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      )
  ) THEN
    RAISE EXCEPTION 'new functions would be born executable by PUBLIC: the global default for functions is missing or grants EXECUTE to PUBLIC';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    JOIN pg_roles r ON r.oid = a.grantee
    WHERE d.defaclobjtype = 'f'
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND a.privilege_type = 'EXECUTE'
      AND r.rolname IN ('anon', 'authenticated')
  ) THEN
    RAISE EXCEPTION 'default privileges still grant EXECUTE on new functions to anon or authenticated';
  END IF;

  FOR v_fn IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
    ORDER BY p.proname
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM aclexplode(COALESCE((SELECT proacl FROM pg_proc WHERE oid = v_fn.oid),
                               acldefault('f', (SELECT proowner FROM pg_proc WHERE oid = v_fn.oid)))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ) INTO v_public;

    IF v_public THEN
      RAISE EXCEPTION 'public.%(%) is still executable by PUBLIC', v_fn.proname, v_fn.args;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND has_function_privilege('anon', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'public.%(%) is still executable by anon', v_fn.proname, v_fn.args;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      v_auth := has_function_privilege('authenticated', v_fn.oid, 'EXECUTE');
      IF v_fn.proname = ANY (v_granted) AND NOT v_auth THEN
        RAISE EXCEPTION 'authenticated lost EXECUTE on public.%(%), which the app calls',
          v_fn.proname, v_fn.args;
      END IF;
      IF NOT (v_fn.proname = ANY (v_granted)) AND v_auth THEN
        RAISE EXCEPTION 'authenticated holds EXECUTE on public.%(%), which the app does not call',
          v_fn.proname, v_fn.args;
      END IF;
    END IF;
  END LOOP;
END
$$;
