-- [DB] rollback for 20261211220000_codify_handle_new_user_trigger.sql
--
-- Puts the function back to the definition the repo's baseline carries, which is also what live Dev
-- runs today, and removes the trigger, because before this migration the repo had none.
--
-- Two consequences while this is applied, both of them the drift #96 describes:
--
--   * search_path goes back to 'public' alone, so a caller's temporary table named profiles is
--     resolved ahead of the real one inside a SECURITY DEFINER function.
--   * the ACL goes back to the built-in default, which is PUBLIC holding EXECUTE.
--
-- On a stack that already had on_auth_user_created before this migration (live Dev), rolling back
-- removes a trigger that existed independently of the repo. That is the intended reading: the repo's
-- baseline state is "no trigger", and the codification is what makes it part of the repo.

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, display_name)
  VALUES (
    new.id,
    -- بناخد الـ username من الميتا داتا، ولو مش موجود بناخد أول جزء من الإيميل
    COALESCE(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    COALESCE(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  );
  RETURN new;
END;
$function$;

-- Back to the built-in default: null ACL, which means PUBLIC holds EXECUTE.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO PUBLIC;
