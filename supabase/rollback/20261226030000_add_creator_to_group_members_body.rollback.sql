-- [DB] #692 rollback: restores the body this migration replaced, exactly as the baseline wrote it.
--
-- That body cannot run - the `ON CONFLICT` clause sits outside the INSERT - and the point of the rollback
-- is to return the schema to the state the migration found, not to a state that works. Nothing calls the
-- function in either state, so rolling back changes no behaviour; it only restores the text.
--
-- The body can only be created with function-body validation off, which is how the baseline created it at
-- `20261210202000_baseline_public_schema.sql:16`. Without this the rollback itself fails to parse.
SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.add_creator_to_group_members()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO group_members (group_id, user_id, role)
  VALUES (NEW.id, NEW.owner_id, 'owner');
  ON CONFLICT (group_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

RESET check_function_bodies;
