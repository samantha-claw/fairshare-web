-- Rollback for 20261231230000_red_case ([API] temporary, CI red-case probe).
DROP FUNCTION IF EXISTS public.probe_narrow_amount();
