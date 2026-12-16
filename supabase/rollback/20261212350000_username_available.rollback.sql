-- [DB] Rollback for 20261212350000_username_available.sql.
--
-- Restores `check_username_available(text)` exactly as the baseline had it - SECURITY DEFINER,
-- `search_path = 'public'`, case-sensitive - and drops `username_available`.
--
-- Worth saying plainly, because a rollback that restores a bug is worth naming: the restored function
-- is the one that disagrees with `profiles_username_ci_idx` on case, and it has no call sites, so
-- after this rollback the app's pre-auth check returns to being broken (every name reads as
-- available) rather than merely wrong on case. Nothing else changes; no data is touched.

CREATE OR REPLACE FUNCTION public.check_username_available(_username text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- ترجع True لو اليوزر مش موجود (متاح)، و False لو موجود (محجوز)
  RETURN NOT EXISTS (SELECT 1 FROM public.profiles WHERE username = _username);
END;
$function$;

DROP FUNCTION IF EXISTS public.username_available(text);
