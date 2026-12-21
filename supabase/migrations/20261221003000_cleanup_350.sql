-- [DB] #350: a group id is not a permission, six foreign keys get their indexes, and one duplicate
-- index goes. Three pieces, each independently revertible.
--
-- 1. THE MEMBERSHIP GATE. `get_friends_to_invite(_group_id)` reads the caller's own friends and then
-- subtracts whoever is already in the group it was handed - without ever asking whether the caller
-- belongs to that group. Every other group-scoped function in the schema gates first, and this was the
-- only one among the 35 `authenticated`-executable SECURITY DEFINER functions that trusted a group id
-- outright. What it leaks is small: which of the caller's own friends are in a group whose id they
-- hold, and group ids are UUIDs so they are not enumerable. It is fixed because the pattern is the
-- problem, not because the leak is large. The refusal is the same sentence and the same `42501` its
-- siblings raise, so a caller that already handles one handles this.
--
-- 2. THE SIX FOREIGN KEY INDEXES. Each of these columns is a foreign key to `profiles(id)` with no
-- index whose leading columns cover it, so the parent-side check a `profiles` delete or an id change
-- performs is a sequential scan of the child table: `expenses.created_by`, `settlements.created_by`,
-- `group_invites.created_by`, `notifications.actor_id`, and `balances_archive.from_user` / `.to_user`.
-- Nothing in the schema filters on them, so this buys nothing for reads.
--
-- WHAT THIS IS NOT. It is not an account-deletion speedup, and the earlier draft of this file said it
-- was. `delete_my_account()` anonymises the profile in place - `UPDATE public.profiles ... WHERE id =
-- auth.uid()` - so the row keeps its id, and since #124 the function no longer deletes the auth user
-- either; it never deletes or re-keys a `profiles` row. Its notifications delete filters on `user_id`
-- with no `is_read` predicate, so the partial unread index does not serve it - the unfiltered
-- `idx_notif_user_created` leads with `user_id` and does. What these indexes serve is a child lookup
-- for a physical delete or an id change on `profiles` - an admin `DELETE FROM auth.users`, a cleanup
-- job, a migration - and not the app's anonymisation path. Of these six, two are ON DELETE RESTRICT
-- (`expenses.created_by`, `settlements.created_by`), three are CASCADE and `notifications.actor_id` is
-- SET NULL, so a delete is refused by whichever referencing row it meets first, not by a check of
-- every child table; the index makes each of those lookups a probe instead of a scan. Two of the six
-- are on the archive table, which nothing writes; they cost one index each on a table of 60 rows.
--
-- 3. ONE DUPLICATE INDEX, AND NOT THE TWO #350 NAMED. The issue counted three duplicates on
-- `balances_archive`. A previous migration (#55, `20261212210000_drop_duplicate_indexes.sql`) looked at
-- exactly those two and deliberately kept them, with a reason that still holds and is better than the
-- issue's: the archive is frozen, nothing writes it, so its duplicate constraints buy no write cost,
-- and dropping one of the two identical UNIQUE constraints would make a future restore from the archive
-- depend on which one survived. The issue's premise - "pure write cost" - is only true of a table
-- something writes. So those two stay, and they go away with whatever decision retires the table
-- (item 4 of #350, still open).
--
-- What does go is `notifications.idx_notif_user_unread`, a partial index on `(user_id) WHERE is_read =
-- false` that `idx_notifications_user_unread` on `(user_id, is_read) WHERE is_read = false` fully
-- covers: same predicate, and the wider index's leading column serves every lookup the narrower one
-- served. Notifications are written constantly, so here the write cost is real.

-- ── 1. The membership gate ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_friends_to_invite(_group_id uuid)
RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
BEGIN
    -- #350: without this the function answered for any group id it was handed. The gate is the same
    -- shape and the same SQLSTATE as its siblings, so a caller already handling one handles this.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id AND user_id = v_caller AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        f.friend_id,
        f.friend_username,
        f.friend_display_name,
        f.friend_avatar_url
    FROM get_my_friends() f
    WHERE f.friend_id NOT IN (
        SELECT user_id FROM public.group_members WHERE group_id = _group_id AND left_at IS NULL
    );
END;
$function$;

-- The grants are unchanged by CREATE OR REPLACE, but they are re-stated here so the file that owns the
-- function also owns its surface.
REVOKE ALL ON FUNCTION public.get_friends_to_invite(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_friends_to_invite(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_friends_to_invite(uuid) TO authenticated;

-- ── 2. The six foreign key indexes ─────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS expenses_created_by_idx ON public.expenses (created_by);
CREATE INDEX IF NOT EXISTS settlements_created_by_idx ON public.settlements (created_by);
CREATE INDEX IF NOT EXISTS group_invites_created_by_idx ON public.group_invites (created_by);
CREATE INDEX IF NOT EXISTS notifications_actor_id_idx ON public.notifications (actor_id);
CREATE INDEX IF NOT EXISTS balances_archive_from_user_idx ON public.balances_archive (from_user);
CREATE INDEX IF NOT EXISTS balances_archive_to_user_idx ON public.balances_archive (to_user);

-- ── 3. The duplicate notifications index ───────────────────────────────────────────────────
DROP INDEX IF EXISTS public.idx_notif_user_unread;
