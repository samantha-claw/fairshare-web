-- Rollback for 20261212210000_drop_duplicate_indexes.sql.
--
-- Recreates every object the migration dropped, with the definition it had: same name, same table,
-- same columns, same order, same uniqueness. Indexes come back empty and are rebuilt from the table,
-- so this is safe on live data but costs a build per index.
--
-- Not destructive: nothing is deleted, and the two constraints come back only if the data still
-- satisfies them, which it must because the surviving constraint enforced the same thing.

-- 1. plain duplicate indexes -----------------------------------------------------------------------
CREATE INDEX activity_log_group_idx ON public.activity_log USING btree (group_id, created_at DESC);

CREATE INDEX splits_expense_idx ON public.expense_splits USING btree (expense_id);
CREATE INDEX idx_splits_user_id ON public.expense_splits USING btree (user_id);
CREATE INDEX splits_user_idx ON public.expense_splits USING btree (user_id);

CREATE INDEX expenses_group_idx ON public.expenses USING btree (group_id);
CREATE INDEX expenses_paid_by_idx ON public.expenses USING btree (paid_by);

CREATE INDEX idx_gm_group_id ON public.group_members USING btree (group_id);
CREATE INDEX idx_group_members_group_id ON public.group_members USING btree (group_id);
CREATE INDEX idx_gm_user_id ON public.group_members USING btree (user_id);

CREATE UNIQUE INDEX idx_gm_group_user ON public.group_members USING btree (group_id, user_id);

CREATE UNIQUE INDEX idx_profiles_username ON public.profiles USING btree (username);
CREATE UNIQUE INDEX profiles_username_key ON public.profiles USING btree (username);

CREATE INDEX settlements_from_idx ON public.settlements USING btree (from_user);
CREATE INDEX settlements_to_idx ON public.settlements USING btree (to_user);

-- 2. the two duplicate unique constraints on group_members -----------------------------------------
ALTER TABLE public.group_members ADD CONSTRAINT group_members_unique_membership UNIQUE (group_id, user_id);
ALTER TABLE public.group_members ADD CONSTRAINT group_members_unique_user UNIQUE (group_id, user_id);
