-- [DB] Rollback for #33: the avatar_url shape rule comes off, the length cap stays.
--
-- Dropping the constraint leaves the column as it was before: capped at 2048 characters by
-- profiles_avatar_url_len, and otherwise unrestricted.

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_avatar_url_shape;
