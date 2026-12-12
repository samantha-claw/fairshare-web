-- [DB] #55: drop the duplicate indexes in public, keeping one of each.
--
-- The baseline faithfully reproduced the live database, and the live database really did carry the same
-- b-tree twice - sometimes three or four times. Every copy is maintained on every insert, update and
-- delete, so each duplicate is pure write cost plus a catalog entry that can drift from its twin.
--
-- HOW "DUPLICATE" WAS DECIDED. Not by column list. Each pair below was compared with
-- pg_get_indexdef() and is identical apart from the index name: same access method, same columns in the
-- same order, same opclass, same sort direction, same INCLUDE columns, no predicate on either side. Two
-- indexes that share a column list but differ in any of that are not duplicates and are not touched.
--
-- WHAT IS NOT DROPPED, and why:
--
--   * public.balances_archive keeps both of its duplicates. It is the frozen copy of the retired
--     balances table (#119), nothing writes it, and the two functions that used
--     ON CONFLICT (group_id, from_user, to_user) against it are gone. Dropping there would buy no write
--     cost and would make a future restore from the archive rely on inference over whichever constraint
--     survived.
--   * No RLS policy is dropped. The issue counted "four redundant RLS policies", and by full definition
--     there are none: the three (table, command) pairs that looked duplicated all carry different
--     expressions. `profiles` SELECT x3 is by design (own row, group participants, contextual).
--     `expenses` SELECT x2 and `expense_splits` SELECT x2 are not duplicates but subsumption - the
--     narrower policy admits a strict subset of what the wider one admits, so it changes nothing that
--     dropping it is invisible today. That is a different claim from "duplicate" and it needs its own
--     decision, so both stay and this migration says so rather than quietly widening or narrowing access.
--
-- UNIQUENESS IS NOT WEAKENED. Two of the sixteen objects are UNIQUE constraints on
-- group_members (group_id, user_id). The third, group_members_group_id_user_id_unique, stays, so the
-- invariant is still enforced by the database. ON CONFLICT (group_id, user_id) inference was tested
-- against the remaining single constraint before this was written, and supabase/tests/duplicate_indexes.sql
-- pins it.

-- 1. plain duplicate indexes -----------------------------------------------------------------------
DROP INDEX public.activity_log_group_idx;

DROP INDEX public.splits_expense_idx;
DROP INDEX public.idx_splits_user_id;
DROP INDEX public.splits_user_idx;

DROP INDEX public.expenses_group_idx;
DROP INDEX public.expenses_paid_by_idx;

DROP INDEX public.idx_gm_group_id;
DROP INDEX public.idx_group_members_group_id;
DROP INDEX public.idx_gm_user_id;

DROP INDEX public.idx_gm_group_user;

DROP INDEX public.idx_profiles_username;
DROP INDEX public.profiles_username_key;

DROP INDEX public.settlements_from_idx;
DROP INDEX public.settlements_to_idx;

-- 2. the two duplicate unique constraints on group_members -----------------------------------------
-- Uniqueness on (group_id, user_id) stays enforced by group_members_group_id_user_id_unique, which is
-- the one named for its purpose and the one ON CONFLICT inference resolves against.
ALTER TABLE public.group_members DROP CONSTRAINT group_members_unique_membership;
ALTER TABLE public.group_members DROP CONSTRAINT group_members_unique_user;
