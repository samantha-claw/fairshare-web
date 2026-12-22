-- Rollback for 20261222180000_group_currency_change (#435).
--
-- Drops the product path and the read, removes the guard trigger, and restores the two stamping
-- functions exactly as they were: `validate_expense_currency` as the baseline wrote it (no
-- SECURITY DEFINER, no lock) and `set_settlement_currency` as `20261212140000` wrote it (SECURITY
-- DEFINER, no lock). No data is touched: a currency already changed by the RPC keeps its value, which
-- is the state the group had before this migration existed.

DROP FUNCTION IF EXISTS public.change_group_currency(uuid, text);
DROP FUNCTION IF EXISTS public.group_currency_locked(uuid);

DROP TRIGGER IF EXISTS trg_group_currency_guard ON public.groups;
DROP FUNCTION IF EXISTS public.group_currency_guard();

CREATE OR REPLACE FUNCTION public.validate_expense_currency()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_group_currency TEXT;
BEGIN
  -- نجيب عملة الجروب
  SELECT currency INTO v_group_currency
  FROM public.groups WHERE id = NEW.group_id;

  -- السحر هنا: بدل ما نرفض، ندي المصروف عملة الجروب أوتوماتيك غصب عنه!
  NEW.currency := v_group_currency;

  RETURN NEW;
END;
$function$;

-- The settlement trigger as `20261212220000_settlement_currency_guard` left it, which is the current
-- definition: the NULL fill, the mismatch refusal and the update immutability, without the #435 lock.
CREATE OR REPLACE FUNCTION public.set_settlement_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_group_currency text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.currency IS DISTINCT FROM OLD.currency THEN
      RAISE EXCEPTION 'settlements.currency is immutable: settlement % is %, it cannot become %',
        NEW.id, OLD.currency, NEW.currency
        USING ERRCODE = '23514',
              HINT = 'A settlement records money moved in its group''s currency at the time it was '
                     'recorded. Record a new settlement instead of changing this one.';
    END IF;
    RETURN NEW;
  END IF;

  SELECT g.currency INTO v_group_currency
  FROM public.groups g
  WHERE g.id = NEW.group_id;

  IF v_group_currency IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.currency IS NULL THEN
    NEW.currency := v_group_currency;
    RETURN NEW;
  END IF;

  IF NEW.currency <> v_group_currency THEN
    RAISE EXCEPTION 'settlement currency % does not match the group currency %', NEW.currency, v_group_currency
      USING ERRCODE = '23514',
            HINT = 'A settlement is recorded in its group''s currency. Change the group''s currency '
                   'first, or record the settlement in the currency the group uses now.';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM anon;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM authenticated;
