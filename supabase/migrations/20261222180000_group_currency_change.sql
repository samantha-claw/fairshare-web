-- [DB] #435: a group's currency may change while the group holds no money, and not after.
--
-- THE RULING. The owner decided on 22 Dec: change is allowed while the group has zero expenses and
-- zero settlements, and forbidden the moment either is recorded; the protection has to be in the
-- database with a code the app can act on, and it has to hold when a currency change and a first
-- expense arrive at the same instant. The currency must stay inside the list #391 established.
--
-- WHERE THE RULE LIVES, AND WHY THERE. A `BEFORE UPDATE OF currency` trigger on `groups`, not a check
-- inside the RPC alone. The RPC is the only client path - there is no UPDATE policy on `groups` for
-- `authenticated` since `20261217134000` - but `service_role` and hand-written SQL write this column
-- too, and a rule that only the RPC enforces is a rule about the product's manners. The trigger holds
-- for every writer, and because it runs inside the UPDATE it also runs under that statement's own row
-- lock, which is the half that makes it race-safe (see below).
--
-- WHY A COUNT ALONE WOULD NOT BE ENOUGH, AND WHAT MAKES IT ENOUGH. Counting expenses takes no lock on
-- rows that do not exist yet, so an expense insert could commit between the count and the currency
-- write. The two triggers that stamp a currency at insert - `validate_expense_currency` on `expenses`
-- and `set_settlement_currency` on `settlements` - now take `FOR SHARE` on the group row before they
-- read its currency. `FOR SHARE` conflicts with the row lock an UPDATE takes, so the two writers
-- serialize on that one row:
--
--   * change first: the insert waits, then re-reads the group row and stamps the NEW currency, which
--     is correct because the change was legal when it committed;
--   * insert first: the UPDATE waits, and when it holds the row the trigger's count sees the committed
--     expense and refuses with P0254.
--
-- Neither order can produce a group whose currency moved with an expense stamped in the old one, which
-- is the state the ruling forbids. Concurrent inserts share the lock, so ordinary expense writing is
-- not serialized by this: only a currency change conflicts with an insert, and a currency change can
-- happen at most once per group.
--
-- THE CODE. P0254, in the user-defined P0 class this schema already uses for money rules: P0252 is the
-- group-delete guard ("this group still holds money"), P0253 is a settlement in the wrong state. A
-- distinct code lets the app say "the currency is locked because money has been recorded" instead of
-- reusing the delete sentence. `DETAIL` carries the counts so a log line explains the refusal without
-- a second query.
--
-- THE LIST. `public.currency_code_supported(text)` - #391's function, already the CHECK behind the
-- expense and settlement allow lists and already pinned to the app's list by
-- `tests/currency-allow-list-sql-parity.test.ts`. A currency outside it is refused here with
-- `create_group`'s own sentence and no custom code, so one rule keeps one message in the app.
--
-- THE ONE ESCAPE HATCH, AND WHY IT EXISTS. A currency change is sometimes the correct repair, and a
-- migration or an operator may need to make one on a group that already holds money. A transaction
-- that means it sets
--
--     SET LOCAL fairshare.allow_group_currency_change = 'on';
--
-- and the guard lets the change through. Nothing in the app can set a GUC - PostgREST issues DML, not
-- session commands - so this cannot be reached by a user, only by an operator or a migration that says
-- what it is doing. This mirrors the escape hatch `20261212130000` gave the expense-currency guard
-- (`fairshare.allow_expense_currency_rewrite`) for exactly the same reason, and the suites that build
-- a multi-currency fixture use it rather than pretending the state is reachable.
--
-- THE LOCK IS CURRENT STATE, NOT A HISTORY. The guard counts live rows, so a group that has had its
-- last expense and last settlement deleted is empty again and the change is allowed - including after
-- `delete_expense` or `cancel_settlement` removed them, which is the ordinary product path. That is the
-- ruled reading (LEAD, 22 Dec, answering [API]'s question on #446): the invariant is that no stored
-- amount is denominated in a currency other than its group's, and once the last row is gone there is
-- nothing left to mislabel, while new rows are stamped in the new currency by the trigger above. A
-- durable "this group once held money" marker would forbid a consistent state and needs schema no part
-- of this rule asks for. The consequence is deliberate: a settings control that reads
-- `group_currency_locked` re-enables itself after the last delete.
--
-- WHAT THIS DOES NOT DO. It does not touch a stored row, and it does not make an existing multi-currency
-- group impossible - one created before this migration with a hand-written UPDATE stays readable. The
-- analysis tab still reads every expense at the group's currency; that is #435's UI half and the
-- analysis work behind it, not this migration.

-- ─── The guard: every writer of groups.currency goes through this ────────────────────────────────
CREATE OR REPLACE FUNCTION public.group_currency_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_expenses    bigint;
  v_settlements bigint;
BEGIN
  IF NEW.currency IS NOT DISTINCT FROM OLD.currency THEN
    RETURN NEW;
  END IF;

  -- The deliberate repair path, documented in the header: unreachable from the app, because a GUC is
  -- a session command and PostgREST does not issue them.
  IF COALESCE(current_setting('fairshare.allow_group_currency_change', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  IF NOT public.currency_code_supported(NEW.currency) THEN
    RAISE EXCEPTION 'Unsupported currency.';
  END IF;

  SELECT count(*), (SELECT count(*) FROM public.settlements s WHERE s.group_id = NEW.id)
    INTO v_expenses, v_settlements
  FROM public.expenses e
  WHERE e.group_id = NEW.id;

  IF v_expenses > 0 OR v_settlements > 0 THEN
    RAISE EXCEPTION 'This group already holds money, so its currency cannot change'
      USING ERRCODE = 'P0254',
            DETAIL = format('group_id=%s expenses=%s settlements=%s', NEW.id, v_expenses, v_settlements);
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.group_currency_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_group_currency_guard ON public.groups;
CREATE TRIGGER trg_group_currency_guard
  BEFORE UPDATE OF currency ON public.groups
  FOR EACH ROW
  EXECUTE FUNCTION public.group_currency_guard();

-- ─── The serialization: both stamping triggers take the group row's lock before reading it ───────
-- `validate_expense_currency` becomes SECURITY DEFINER for the lock: `SELECT ... FOR SHARE` needs the
-- privilege to lock the row, and the caller has INSERT on `expenses` but no UPDATE on `groups`. The
-- body still only reads one column and assigns it, so running it as the owner grants nothing a member
-- could not already read, and `set_settlement_currency` has been SECURITY DEFINER since it was written.
CREATE OR REPLACE FUNCTION public.validate_expense_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_group_currency TEXT;
BEGIN
  -- #435: the lock is what makes the currency-change guard race-safe; it is released at commit, so a
  -- rolled-back insert never blocks a change. Read the currency after taking it, never before.
  PERFORM 1 FROM public.groups WHERE id = NEW.group_id FOR SHARE;

  -- نجيب عملة الجروب
  SELECT currency INTO v_group_currency
  FROM public.groups WHERE id = NEW.group_id;

  -- السحر هنا: بدل ما نرفض، ندي المصروف عملة الجروب أوتوماتيك غصب عنه!
  NEW.currency := v_group_currency;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_expense_currency() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_settlement_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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

  -- #435: the same lock as the expense trigger, for the same reason - a settlement is money too. Taken
  -- before the group's currency is read, so a concurrent currency change either happens first (and this
  -- row is stamped with the new code) or waits.
  PERFORM 1 FROM public.groups WHERE id = NEW.group_id FOR SHARE;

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

REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM PUBLIC, anon, authenticated;

-- ─── The product path: owner-only, one call, and a record of what changed ─────────────────────────
CREATE OR REPLACE FUNCTION public.change_group_currency(_group_id uuid, _currency text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_code    text := upper(btrim(coalesce(_currency, '')));
  v_group   RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone so "not there" and "not yours" give the same answer: a stranger learns nothing about
  -- which group ids exist.
  SELECT id, owner_id, currency INTO v_group
  FROM public.groups WHERE id = _group_id
  FOR UPDATE;

  IF NOT FOUND OR v_group.owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can change its currency' USING ERRCODE = '42501';
  END IF;

  IF v_code = '' THEN
    RAISE EXCEPTION 'Unsupported currency.';
  END IF;

  IF v_code = v_group.currency THEN
    RETURN;  -- nothing to do, and nothing to log
  END IF;

  -- The guard trigger does the refusing: the allow list and the money check live there so a direct
  -- UPDATE is held to the same rule. This statement carries the permission, the lock and the record.
  UPDATE public.groups SET currency = v_code WHERE id = _group_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'group_updated',
    jsonb_build_object('field', 'currency', 'from', v_group.currency, 'to', v_code)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.change_group_currency(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_group_currency(uuid, text) TO authenticated;

-- ─── The read the app uses to disable the control, so the rule is not re-implemented in the UI ────
CREATE OR REPLACE FUNCTION public.group_currency_locked(_group_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid
  ) AND NOT EXISTS (
    SELECT 1 FROM public.groups g WHERE g.id = _group_id AND g.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this group' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (SELECT 1 FROM public.expenses e WHERE e.group_id = _group_id)
      OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.group_id = _group_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.group_currency_locked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_currency_locked(uuid) TO authenticated;
