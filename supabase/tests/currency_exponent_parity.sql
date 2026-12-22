-- [DB] #419: the app and the database must agree on how many decimals a currency has.
--
-- The database defines it in `public.currency_exponent()` - 0 for JPY, 3 for BHD/JOD/KWD/OMR, 2 for
-- the rest of its allow list, NULL outside it. The app defines it again by asking `Intl.NumberFormat`
-- through `lib/money.ts`, capped at `STORED_AMOUNT_SCALE`. They agree on every currency the app offers
-- today; nothing keeps them agreeing.
--
-- Two ways it goes wrong, both quiet where the mistake is made and visible only at a user's save:
--   * a currency is added to the database's allow list without its exponent, and falls through to
--     `ELSE 2`, so the app accepts a third decimal the write rule then refuses;
--   * a Node upgrade moves Intl's answer, and the app moves while the database does not.
--
-- This file compares the two directly. The Migrations job generates the app's side:
--
--   -v currency_exponents="$(node scripts/currency-exponents.mjs)"
--
-- Everything runs inside a transaction that rolls back.

\set ON_ERROR_STOP on
\if :{?currency_exponents}
\else
  DO $$ BEGIN
    RAISE EXCEPTION 'currency_exponent_parity: currency_exponents is not set; run with -v currency_exponents=$(node scripts/currency-exponents.mjs)';
  END $$;
\endif

BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- The app's side, as it arrives: "USD:2,EGP:2,...".
CREATE TEMP TABLE app_codes (code text PRIMARY KEY, exponent int NOT NULL);
INSERT INTO app_codes (code, exponent)
SELECT split_part(pair, ':', 1), split_part(pair, ':', 2)::int
FROM unnest(string_to_array(:'currency_exponents', ',')) AS pair
WHERE pair <> '';

-- The database's side: the allow list lives inside `currency_code_supported`, so it is read from the
-- function that holds it rather than repeated here. A change of shape in that function fails the
-- second check below instead of silently shrinking this file's world.
CREATE TEMP TABLE db_codes AS
SELECT DISTINCT m[1] AS code
FROM pg_proc p
CROSS JOIN LATERAL regexp_matches(p.prosrc, '''([A-Z]{3})''', 'g') AS m
WHERE p.proname = 'currency_code_supported';

SELECT pg_temp.check(
  (SELECT count(*) FROM app_codes) > 0,
  'the app side arrived, so an empty map cannot pass this file');

SELECT pg_temp.check(
  (SELECT count(*) FROM db_codes) > 0,
  'the allow list was read out of currency_code_supported()');

SELECT pg_temp.check(
  NOT EXISTS (
    SELECT 1 FROM db_codes d
    WHERE NOT EXISTS (SELECT 1 FROM app_codes a WHERE a.code = d.code)
  ),
  'every currency the database accepts is one the app offers - found '
  || coalesce((
       SELECT string_agg(d.code, ', ' ORDER BY d.code)
       FROM db_codes d
       WHERE NOT EXISTS (SELECT 1 FROM app_codes a WHERE a.code = d.code)
     ), 'none'));

SELECT pg_temp.check(
  NOT EXISTS (
    SELECT 1 FROM app_codes a WHERE NOT public.currency_code_supported(a.code)
  ),
  'every currency the app offers is one the database accepts - found '
  || coalesce((
       SELECT string_agg(a.code, ', ' ORDER BY a.code)
       FROM app_codes a WHERE NOT public.currency_code_supported(a.code)
     ), 'none'));

SELECT pg_temp.check(
  NOT EXISTS (
    SELECT 1 FROM app_codes a
    WHERE public.currency_exponent(a.code) IS DISTINCT FROM a.exponent
  ),
  'the two definitions agree on every currency - found '
  || coalesce((
       SELECT string_agg(
         format('%s app=%s db=%s', a.code, a.exponent, coalesce(public.currency_exponent(a.code)::text, 'NULL')),
         '; ' ORDER BY a.code)
       FROM app_codes a
       WHERE public.currency_exponent(a.code) IS DISTINCT FROM a.exponent
     ), 'none'));

ROLLBACK;
