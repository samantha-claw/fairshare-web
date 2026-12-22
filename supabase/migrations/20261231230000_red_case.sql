-- [API] Temporary: proves the money-scale guard fails in CI, not only on a scratch database.
-- This file is deleted with the branch that carries it and must not merge.
--
-- The guard in supabase/tests/money_scale_columns.sql reads pg_proc for a plpgsql variable narrower
-- than the money columns store. This function declares one at numeric(12,2) while the columns are
-- numeric(14,4), which is the exact shape that assertion exists to catch.
CREATE OR REPLACE FUNCTION public.probe_narrow_amount()
RETURNS void
LANGUAGE plpgsql
AS $function$
DECLARE
  amount_total numeric(12,2);
BEGIN
  RETURN;
END $function$;
