-- [DB] #692: `add_creator_to_group_members` is a valid function again.
--
-- THE DEFECT. `20261210202000_baseline_public_schema.sql:292-299` closes the INSERT with a semicolon and
-- then writes `ON CONFLICT (group_id, user_id) DO NOTHING` as its own statement. plpgsql does not parse a
-- body until the first call, and the baseline sets `check_function_bodies = false` at `:16`, so the
-- definition was accepted and every call would raise `syntax error at or near "ON"` instead of adding the
-- group's creator to `group_members`.
--
-- WHY IT NEVER SURFACED. Nothing calls it. No migration creates a trigger on `groups` that executes it,
-- the app never names it, and it `RETURNS trigger` so PostgREST cannot expose it as an RPC. On the Dev
-- Copy, `SELECT tgname, tgrelid::regclass FROM pg_trigger WHERE tgfoid =
-- 'public.add_creator_to_group_members'::regproc` returns no rows. Group creation goes through
-- `create_group()`, which writes the owner's membership itself. So this is a latent defect repaired, not
-- an incident: the function has been broken since the baseline and nothing has been failing because of it.
--
-- WHY FIX RATHER THAN DROP. Dropping is the smaller change only if nothing outside the migrations attached
-- a trigger to it. That is true on Dev and unverifiable in production from here, and a DROP would fail on
-- the dependency if it were false. A corrected body is right in both worlds: dead code that is valid, or a
-- live trigger that starts working.
--
-- The pin is restated deliberately: `CREATE OR REPLACE` replaces the whole definition, so omitting
-- `SET search_path` would silently drop the `'public', pg_temp` pin `20261211200000` gave it.

CREATE OR REPLACE FUNCTION public.add_creator_to_group_members()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO group_members (group_id, user_id, role)
  VALUES (NEW.id, NEW.owner_id, 'owner')
  ON CONFLICT (group_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$function$;
