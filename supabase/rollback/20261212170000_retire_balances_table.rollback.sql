-- [DB] rollback for 20261212170000_retire_balances_table.sql
--
-- Puts the stored table and its writers back exactly as they were: the two functions, the two triggers,
-- the policy, the name, and the grants the policy relied on. It does not restore any drift the table
-- accumulated between its last write and this rollback - the table was not being written while it was
-- archived, so a re-enabled trigger resumes from the archived values and the drift stays.
--
-- This rollback is safe to run at any time: nothing in Step 3 reads the archive, so reverting it does
-- not break the new definition or the readers.

ALTER TABLE IF EXISTS public.balances_archive RENAME TO balances;

-- No table grants are restored: measured on the dev copy, `balances` carried grants for postgres only,
-- and the policy below is what the app's role relied on. Adding grants here would hand out access the
-- table never had.
CREATE POLICY balances_select_members ON public.balances
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = balances.group_id AND gm.user_id = auth.uid()
  ));

CREATE OR REPLACE FUNCTION public.update_balances_on_split()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id UUID;
  v_paid_by UUID;
BEGIN
  -- Get expense metadata
  SELECT group_id, paid_by
  INTO v_group_id, v_paid_by
  FROM public.expenses
  WHERE id = NEW.expense_id;

  -- Skip if the beneficiary IS the payer (no debt to self)
  IF NEW.user_id = v_paid_by THEN
    RETURN NEW;
  END IF;

  -- Upsert: beneficiary owes payer
  INSERT INTO public.balances (group_id, from_user, to_user, amount)
  VALUES (v_group_id, NEW.user_id, v_paid_by, NEW.amount)
  ON CONFLICT (group_id, from_user, to_user)
  DO UPDATE SET
    amount = public.balances.amount + EXCLUDED.amount,
    updated_at = now();

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_balances_on_settlement_approved()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Only act when status transitions TO 'completed'
  IF NEW.status = 'completed' AND OLD.status != 'completed' THEN
    -- Update the balance: from_user paid to_user
    INSERT INTO public.balances (group_id, from_user, to_user, amount, updated_at)
    VALUES (NEW.group_id, NEW.from_user, NEW.to_user, NEW.amount, now())
    ON CONFLICT (group_id, from_user, to_user)
    DO UPDATE SET
      amount = balances.amount - NEW.amount,
      updated_at = now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_update_balances
  AFTER INSERT ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.update_balances_on_split();

CREATE TRIGGER trg_update_balances_settlement_approved
  AFTER UPDATE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.update_balances_on_settlement_approved();
