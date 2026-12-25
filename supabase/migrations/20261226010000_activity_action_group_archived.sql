-- [DB] #477: the activity_log action an archive writes.
--
-- Its own migration for one reason: PostgreSQL refuses to use a value added by ALTER TYPE ... ADD VALUE
-- in the same transaction that adds it, and the Supabase runner wraps each migration in one. Splitting
-- it is the only way the archive RPC in the next file can log without a second apply.
ALTER TYPE public.activity_action ADD VALUE IF NOT EXISTS 'group_archived';
