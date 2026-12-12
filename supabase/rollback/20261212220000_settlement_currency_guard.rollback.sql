-- Rollback for 20261212220000_settlement_currency_guard.sql.
--
-- Restores `set_settlement_currency()` and its trigger to the 20261212140000 shape: fill from the
-- group when the currency is NULL, no check on a supplied value, BEFORE INSERT only.
--
-- This reopens the hole the migration closed, so it is the rollback to use only if the guard itself
-- has to be withdrawn. It is not destructive: no row is touched, no column changes, and any row
-- already stored keeps the currency it has. The COMMENT added on the column is dropped with the
-- migration's intent, so it is reset here to the pre-migration state (no comment).

CREATE OR REPLACE FUNCTION public.set_settlement_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.currency IS NULL THEN
    SELECT g.currency INTO NEW.currency
    FROM public.groups g
    WHERE g.id = NEW.group_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM anon;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM authenticated;

DROP TRIGGER IF EXISTS trg_set_settlement_currency ON public.settlements;
CREATE TRIGGER trg_set_settlement_currency
  BEFORE INSERT ON public.settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_settlement_currency();

COMMENT ON COLUMN public.settlements.currency IS NULL;
