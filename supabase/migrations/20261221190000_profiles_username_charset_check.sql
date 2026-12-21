-- [DB] #382: the username alphabet reaches the column, as a CHECK against the function #387 shipped.
--
-- THE DECISION, AND WHOSE IT IS. #387 moved the alphabet into `public.username_charset_ok(text)` and
-- pointed `public.username_available(text)` at it, and deliberately stopped there: a column-level rule
-- makes `Khaled` unstorable, which is a product decision rather than a drift fix. The decision to put
-- it on the column is LEAD's, taken within the standing delegation over development, the Dev Copy and
-- the backlog - not Production, real user data, secrets or billing - so it needs no owner's words of
-- its own. The attribution of a direct owner ruling for it is unverified from this lane, and does not
-- affect the decision either way: what this migration implements is the delegated call.
--
-- WHY THE FILE NAME ENDS IN `_charset_check` AND NOT `_username_charset`. `tests/username-alphabet-sql-parity.test.ts`
-- reads the last migration whose name ends in `_username_charset.sql` and treats it as the definition of
-- the alphabet, because that is what `20261220210000_username_charset.sql` is. This file is the
-- constraint, not the alphabet - it contains no regex on purpose, it calls the function - so it must not
-- take that name, or the parity test would compare the app's constant against a file that has no copy
-- of it. The suffix is load-bearing.
--
-- ORDER, AND WHY IT IS 190000. This runs after `20261221180000_username_normalise`, and that order is
-- what makes the rule safe for new signups: the trigger now normalises every generated name into this
-- alphabet, so the CHECK refuses only what no path should have written. The fallback the normaliser
-- produces (`user_` plus eight hex digits) and the suffixed name at the 30-character bound (23 + 1 +
-- 6) are both inside this rule, and the suite pins exactly that.
--
-- WHY IT MATTERS EVEN THOUGH THE RPC ALREADY REFUSES. `username_available` is a check a caller may
-- skip. `handle_new_user()`, the backfill, an import, an admin statement or a future integration can
-- all write a username without asking it, and until now the column accepted `Khaled`, `kha-led` and a
-- 40-character name as long as it passed `username_length`. After this, the alphabet and the length
-- are both facts about the column.
--
-- WHAT CHANGES FOR A CALLER. A write outside the alphabet now fails with 23514 instead of landing.
-- That includes mixed case, which three test suites used to rely on being storable; they are rewritten
-- in this PR rather than exempted, because the exemption would be the rule not applying.
--
-- WHAT DOES NOT CHANGE. `profiles_username_ci_idx` on `lower(username)` stays. It can no longer be
-- reached by a mixed-case insert - the CHECK refuses that first - so its case-insensitivity is now
-- belt over braces rather than the only guard; `username_available` still lowercases its input, which
-- is why `TAKEN_NAME` still answers "taken" for a stored `taken_name`.
--
-- WHAT THIS DOES NOT DO. It rewrites nothing: no UPDATE, no backfill, no normalisation of a stored
-- name. A profile outside the alphabet makes the preflight refuse the install, and the count is in
-- the error message. The decision about those rows belongs to whoever owns the data.
--
-- MEASURED BEFORE WRITING, on Dev `clrkvpzkfjpkphscdidy` on 21 Dec: 33 profiles, 0 violating the
-- alphabet, 0 outside 3..30 characters, 0 with uppercase, 0 with a dot or hyphen, 0 NULL. Production
-- was not read, and no assumption is made that it looks the same.
--
-- THE GRANTS. A CHECK's expression is evaluated as the role performing the write, so every role that
-- can insert or update `profiles.username` needs EXECUTE on `username_charset_ok`. #387 granted it to
-- `authenticated` and `service_role`, which are the roles that write profiles; `anon` has no insert
-- path to the table and gets nothing here.

-- ── Preflight: refuse to install over rows the constraint would refuse ─────────────────────────────
DO $$
DECLARE
  v_bad bigint;
BEGIN
  SELECT count(*) INTO v_bad
  FROM public.profiles
  WHERE NOT public.username_charset_ok(username)
     OR username IS NULL
     OR char_length(username) < 3
     OR char_length(username) > 30;

  IF v_bad > 0 THEN
    RAISE EXCEPTION
      'refusing to install the username charset check: % profile(s) already hold a username outside the alphabet or outside 3..30 characters',
      v_bad
      USING HINT = 'Nothing has been changed. Those rows keep their stored username until their owner decides what they should become; this migration does not rewrite an existing name.';
  END IF;
END $$;

-- ── The rule on the column ────────────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_charset
  CHECK (public.username_charset_ok(username));

COMMENT ON CONSTRAINT profiles_username_charset ON public.profiles IS
  '#382: the username alphabet, on the column. Reads public.username_charset_ok(), which #387 made the single definition and lib/username-availability.ts mirrors; the length bound stays in username_length. Mixed case is refused here, which is why the suites no longer store it.';
