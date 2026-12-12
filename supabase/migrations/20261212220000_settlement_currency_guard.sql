-- [DB] Track B: a settlement records money in its group's currency, and cannot be moved to another one.
--
-- WHAT WAS WRONG. `settlements.currency` was added in `20261212140000` with each row backfilled from
-- its group, and `trg_set_settlement_currency` fills it from the group - but only when it is NULL. An
-- explicit different currency was accepted silently: probed on Dev, `EGP` inserted into a JPY group
-- stored `EGP`, `NULL` stored `JPY`. Nothing refused it, nothing coerced it, nothing logged it. The
-- only other rule on the column is `settlements_currency_format`, which asks for three capital
-- letters and says nothing about which three.
--
-- WHO COULD DO IT. Nobody with a client. `create_settlement` has no currency parameter - it reads the
-- group's currency and passes it explicitly - and `authenticated` holds SELECT only on `settlements`
-- (no INSERT grant and no INSERT policy, pinned by `supabase/tests/grant_matrix.sql`). The writers
-- who can reach the column are `service_role`, the migration role and anyone holding a direct
-- connection. This guard is a floor under those writers, not a fix for a live defect.
--
-- WHY THE CHECK IS SPLIT. A group's currency can change after settlements exist; that is ordinary,
-- and `20261212140000` already labels the backfill it had to guess at. So:
--
--   * BEFORE INSERT - NULL still fills from the group (unchanged behaviour), and a supplied currency
--     must equal the group's current currency.
--   * BEFORE UPDATE - the currency must not change at all. Comparing it to the group's *current*
--     currency on update would refuse to approve an old settlement in a group that has since changed
--     currency, which is a legitimate row rather than a corrupt one. Immutability protects the bucket
--     the row was recorded in without making old rows unmaintainable.
--
-- NOT CHANGED. No existing row is backfilled or normalised, no response shape moves, no RPC signature
-- changes, and neither writer of settlements today is affected: `create_settlement` passes the group's
-- own currency, `respond_to_settlement` only touches `status` and `settled_at`.
--
-- ERROR CLASS. Both refusals are `23514` (check_violation), the class the app already maps to "the
-- numbers changed, refresh". No client path reaches either one today, so the message text is written
-- for a service-role writer or a migration author rather than for a screen.
--
-- RACE. `create_settlement` reads the group's currency in one statement and inserts in the next, so a
-- group-currency change committed in between leaves the two disagreeing and the insert is refused
-- instead of being stored in the wrong bucket. The retry succeeds against the new currency: refusing
-- is recoverable, a wrong bucket is not.

CREATE OR REPLACE FUNCTION public.set_settlement_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_group_currency text;
BEGIN
  -- A settlement is recorded in one currency and stays in it. Updating the row (approving it,
  -- rejecting it, correcting the amount) must not be able to move it to another currency bucket,
  -- and must not be refused because the group has changed currency since.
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

  -- group_id is NOT NULL with a foreign key, so a missing group is the FK's business, not ours.
  -- Leave the row alone rather than inventing a currency the FK will reject anyway.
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

-- The trigger has to cover UPDATE as well, which is the whole point of the immutability branch.
DROP TRIGGER IF EXISTS trg_set_settlement_currency ON public.settlements;
CREATE TRIGGER trg_set_settlement_currency
  BEFORE INSERT OR UPDATE ON public.settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_settlement_currency();

COMMENT ON COLUMN public.settlements.currency IS
  'The group''s currency at the time the settlement was recorded. Filled from the group when NULL on '
  'insert, must match the group when supplied, and immutable once stored: a group can change currency '
  'later, and the row stays in the bucket it was recorded in.';
