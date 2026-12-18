-- [DB] #250: a group that holds money cannot be deleted.
--
-- THE PROBLEM. `groups` is deleted by a plain `DELETE` under the `groups_delete` policy, which allows
-- the owner and nobody else. That is the right permission and the wrong consequence: every foreign key
-- that points at a group is `ON DELETE CASCADE`, checked in pg_constraint rather than assumed -
-- `expenses`, `expense_splits` through their expense, `settlements`, `activity_log`, `group_members`,
-- `group_invites` and `balances_archive`. So one statement by one owner destroys every other member's
-- ledger rows for that group, silently and irreversibly, and nothing in the database refuses it.
--
-- (An earlier draft of this header said those rows stayed behind because their keys were RESTRICT.
-- That was wrong: `[API]` caught it in review, and the truth is worse than the draft - there was no
-- accidental protection at all, only rows that vanish with the group.)
--
-- THE OWNER'S DECISION, 22:34 EET: block permanent deletion of a group that has expenses OR
-- settlements. A group with neither is still deletable - a guard that traps somebody in an empty group
-- they cannot remove is its own bug - and the refusal points at transfer ownership (#252) rather than
-- only saying no. Archiving a group is post-sprint and is not built here.
--
-- WHY A TRIGGER AND NOT A POLICY. `USING` on a DELETE policy decides which rows a caller may see well
-- enough, but it cannot tell them why, and it would have to duplicate the same two EXISTS checks in a
-- predicate whose failure surfaces as "0 rows deleted" - indistinguishable from not being the owner.
-- A BEFORE DELETE trigger runs after the policy has already decided the caller may delete this row, so
-- it is exactly the place where "you may, but not while this is true" belongs, and it can raise a
-- sentence with a code and a hint.
--
-- IT APPLIES TO EVERY ROLE, including service_role and the migration role. An exemption for a
-- privileged role is the quiet bypass this exists to close; if a future task genuinely needs to remove
-- a group with rows in it, that task can drop the trigger in the same transaction and say so.
--
-- The counts in DETAIL are what the app needs to write its own sentence, and the code is dedicated
-- (`P0252`) so it can be mapped without matching prose - the same reasoning as #92's `P0092`.

CREATE OR REPLACE FUNCTION public.guard_group_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expenses    bigint;
  v_settlements bigint;
BEGIN
  SELECT count(*) INTO v_expenses    FROM public.expenses    WHERE group_id = OLD.id;
  SELECT count(*) INTO v_settlements FROM public.settlements WHERE group_id = OLD.id;

  IF v_expenses > 0 OR v_settlements > 0 THEN
    RAISE EXCEPTION 'This group still holds money and cannot be deleted'
      USING ERRCODE = 'P0252',
            DETAIL  = format('expenses=%s settlements=%s', v_expenses, v_settlements),
            HINT    = 'Transfer ownership to another member and leave the group instead. A group can be deleted once it has no expenses and no settlements.';
  END IF;

  RETURN OLD;
END;
$function$;

-- It is a trigger function, not an RPC: nothing but the trigger should be able to call it.
REVOKE ALL ON FUNCTION public.guard_group_delete() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_group_delete() FROM anon;
REVOKE ALL ON FUNCTION public.guard_group_delete() FROM authenticated;

DROP TRIGGER IF EXISTS trg_guard_group_delete ON public.groups;
CREATE TRIGGER trg_guard_group_delete
  BEFORE DELETE ON public.groups
  FOR EACH ROW EXECUTE FUNCTION public.guard_group_delete();

COMMENT ON FUNCTION public.guard_group_delete() IS
  '#250: refuses to delete a group that still has expenses or settlements, so an owner cannot remove '
  'other members'' ledger unilaterally. Transfer ownership and leave instead.';

-- Guard: the properties that make the refusal reachable and unavoidable, asserted at this point in the
-- chain so a later migration that drops or recreates any of it fails the apply rather than the delete.
DO $$
DECLARE
  v_missing text[] := ARRAY[]::text[];
  v_src     text;
  v_pin     text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.guard_group_delete()'::regprocedure;

  IF v_src IS NULL THEN
    v_missing := array_append(v_missing, 'guard_group_delete() missing');
  ELSE
    IF position('expenses' in v_src) = 0 OR position('settlements' in v_src) = 0 THEN
      v_missing := array_append(v_missing, 'the function does not check both expenses and settlements');
    END IF;
    IF position('P0252' in v_src) = 0 THEN
      v_missing := array_append(v_missing, 'the refusal lost its dedicated SQLSTATE');
    END IF;
  END IF;

  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.guard_group_delete()'::regprocedure;
  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    v_missing := array_append(v_missing, 'the function lost its search_path pin');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.guard_group_delete()'::regprocedure AND prosecdef
  ) THEN
    v_missing := array_append(v_missing, 'the function lost SECURITY DEFINER');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.groups'::regclass
      AND tgname = 'trg_guard_group_delete'
      AND NOT tgisinternal
      AND (tgtype & 2) <> 0           -- BEFORE
      AND (tgtype & 8) <> 0           -- DELETE
      AND (tgtype & 1) <> 0           -- FOR EACH ROW
  ) THEN
    v_missing := array_append(v_missing, 'trg_guard_group_delete is missing or is not a BEFORE DELETE row trigger');
  END IF;

  IF has_function_privilege('anon', 'public.guard_group_delete()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_group_delete()', 'EXECUTE') THEN
    v_missing := array_append(v_missing, 'a client role can execute the trigger function');
  END IF;

  IF array_length(v_missing, 1) > 0 THEN
    RAISE EXCEPTION 'guard_group_delete guard failed: %', array_to_string(v_missing, '; ');
  END IF;
END $$;
