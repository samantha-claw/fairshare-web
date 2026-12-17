-- [DB] #33: `profiles.avatar_url` may only hold an avatar we can actually render.
--
-- Before this, the only rule on the column was a 2048-character cap (20261212270000_avatar_url_cap).
-- Any string fitted, including a `javascript:` URI or a host of someone else's choosing, and the value
-- is rendered in an `<img src>` on every screen that shows a member. LEAD approved this as [DB]'s own
-- change, part of #33.
--
-- What the column actually holds on Dev today, counted rather than guessed: 21 NULL, 10 public URLs
-- into our own `avatars` bucket, 2 `lh3.googleusercontent.com` account pictures, 0 empty. So the
-- constraint allows exactly those shapes plus the empty string the app uses for "no avatar", and
-- refuses everything else.
--
-- The host is deliberately a family rather than one project ref: the ref differs between the Dev copy
-- and Production, so a constraint naming one of them would be wrong in the other. What is pinned is
-- the scheme, the host family and - for our own storage - the public path into the `avatars` bucket,
-- which is what makes a stored URL point at a real object rather than merely at Supabase.
--
-- WHAT THIS DOES NOT GUARANTEE: that the URL renders. `[a-z0-9-]+\.supabase\.co` admits any Supabase
-- project's storage, while the CSP's `img-src` admits only this project's host, so a URL pointing at
-- another project's public object passes the column and is then refused by the browser - the avatar
-- falls back to initials, silently. Read this as "a value we can render if the project is ours", not
-- as "a value that will render".
--
-- The 2048-character cap stays where it is; this is a separate constraint so a rollback removes only
-- the shape rule.
--
-- ORDER: this runs after 20261217193000_handle_new_user_avatar_host, and the guard below refuses to
-- apply if the signup trigger is not filtering the same rule. A CHECK that can abort a signup is not
-- a constraint on data, it is a constraint on whether people can register - so the trigger has to be
-- dropping an unrecognised host to NULL before this column starts refusing it.

-- Guard: the trigger that writes this column must already filter the same rule.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.handle_new_user()'::regprocedure;
  IF v_src IS NULL OR position('googleusercontent' in v_src) = 0 THEN
    RAISE EXCEPTION
      'handle_new_user() does not filter the avatar host yet: apply 20261217193000_handle_new_user_avatar_host first, or a picture from an unrecognised host becomes a failed signup';
  END IF;
END $$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_url_shape
  CHECK (
    avatar_url IS NULL
    OR avatar_url = ''
    OR avatar_url ~ '^https://([a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/|[a-z0-9-]+\.googleusercontent\.com/)'
  );

COMMENT ON CONSTRAINT profiles_avatar_url_shape ON public.profiles IS
  'An avatar is NULL, empty, a public object in our own avatars bucket, or a Google account picture. '
  'Anything else - another host, plain http, a non-URL scheme - is refused at the column.';
