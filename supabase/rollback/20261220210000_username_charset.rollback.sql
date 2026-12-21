-- [DB] Rollback for #382: the RPC goes back to carrying its own literal, and the function goes away.
--
-- Nothing else depends on the function - this migration deliberately does not constrain
-- `profiles.username`, so there is no constraint to drop first - which is why the drop can be last and
-- unconditional.

CREATE OR REPLACE FUNCTION public.username_available(_username text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_name text;
BEGIN
  IF _username IS NULL THEN
    RETURN false;
  END IF;

  v_name := lower(btrim(_username));

  IF v_name !~ '^[a-z0-9_]{3,30}$' THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE lower(p.username) = v_name
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.username_available(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.username_available(text) FROM anon;
REVOKE ALL ON FUNCTION public.username_available(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO anon;
GRANT EXECUTE ON FUNCTION public.username_available(text) TO authenticated;

DROP FUNCTION IF EXISTS public.username_charset_ok(text);
