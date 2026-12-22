-- [API] The stored amount scale, asked of the database instead of read out of the migration text.
--
-- #299/#301: the app accepts no more decimals than the money columns store, and the one number both
-- sides agree on lives in `lib/money-scale.json`. `STORED_AMOUNT_SCALE` is imported from it, and the
-- Migrations job passes it here as `-v stored_amount_scale=...`.
--
-- This file asks the catalogue what the columns actually are, on the schema the chain has just built.
-- Renames, dropped columns, ADD COLUMN, comments and statement order are resolved before it runs, so
-- nothing here parses SQL and no comment can move the answer.
--
--   1. there is a money column at all, so an empty result cannot pass;
--   2. every money column stores the same number of decimals;
--   3. that number is the one the app accepts;
--   4. no column was widened by narrowing the integer digits;
--   5. no function declares a scaled numeric narrower than the money columns store.
--
-- Everything runs inside a transaction that rolls back.

\set ON_ERROR_STOP on
\if :{?stored_amount_scale}
\else
  DO $$ BEGIN
    RAISE EXCEPTION 'money_scale_columns: stored_amount_scale is not set; run with -v stored_amount_scale=$(jq -r .storedAmountScale lib/money-scale.json)';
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

-- The money columns, as the catalogue sees them: one definition every assertion below asks about.
CREATE VIEW pg_temp.money_columns AS
SELECT c.table_name, c.numeric_precision AS precision, c.numeric_scale AS scale
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
  AND c.column_name = 'amount'
  AND c.data_type = 'numeric';

SELECT pg_temp.check(
  (SELECT count(*) FROM pg_temp.money_columns) >= 4,
  'the catalogue shows the money columns, so an empty result cannot pass this file');

SELECT pg_temp.check(
  (SELECT count(DISTINCT scale) FROM pg_temp.money_columns) = 1,
  'every money column stores the same number of decimals');

SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM pg_temp.money_columns WHERE scale <> :stored_amount_scale::int),
  'and that number is the one the app accepts: STORED_AMOUNT_SCALE');

SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM pg_temp.money_columns WHERE precision - scale < 10),
  'and no column gave up integer digits to gain decimals');

-- plpgsql variable types are not in the catalogue, so this one assertion has to read the function
-- source. Comments are stripped first: the invariant's own body explains that it was "widened from
-- numeric(12,2)", and without the strip that sentence reads as a declaration and fails the check.
--
-- The variable's name is deliberately not part of the match. An earlier version only looked at names
-- containing `amount`, which missed `v_split_total numeric(12,2)` - the second variable the split-sum
-- invariant declares - and a guard that depends on naming is wrong again the next time somebody writes
-- `v_sum`. The cost of dropping the filter is that a non-money scaled numeric narrower than the money
-- columns also fails; the chain declares two such variables, both numeric(14,4), so the cost today is
-- nothing, and the failure message says so rather than reading as a bug.
--
-- `returns` is not in the exemption list, because it cannot appear here: `prosrc` holds the body and not
-- the signature. Return types are deliberately not checked by either guard: PostgreSQL does not enforce
-- a function's return typmod - `RETURNS numeric(5,2)` hands back 123456.789 unharmed where a real cast
-- raises numeric field overflow - so a narrow return type is documentation rather than a rounding. The
-- measurement is recorded in `tests/fixtures/amount-columns.ts`.
WITH source AS (
  SELECT p.proname,
         regexp_replace(regexp_replace(p.prosrc, '/\*[\s\S]*?\*/', ' ', 'g'), '--[^\n]*', ' ', 'g') AS body
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
), matched AS (
  SELECT s.proname,
         m[1] AS decl,
         m[2]::int AS scale
  FROM source s,
       LATERAL regexp_matches(s.body, '(\m[a-z_][a-z_0-9]*\s+numeric\(\s*[0-9]+\s*,\s*([0-9]+)\s*\))', 'gi') AS m
  -- `AS numeric(p,s)` is a cast, not a declaration: the word before the type is the CAST keyword.
  WHERE m[1] !~* '^(as|cast)\s'
)
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM matched WHERE scale < :stored_amount_scale::int),
  -- Name the function and the declaration it kept: "something is wrong" sends the next person
  -- looking through every function, and this assertion exists for a function nobody has written yet.
  coalesce(
    (SELECT 'and no function declares a scaled numeric narrower than the money columns store - found '
            || string_agg(format('%s() declares %s while the columns store %s', proname, decl, :stored_amount_scale::int), '; ')
            || ' (a non-money scaled numeric counts too: declare it unscaled, or say in the function why it needs a scale)'
     FROM matched WHERE scale < :stored_amount_scale::int),
    'and no function declares a scaled numeric narrower than the money columns store'));

ROLLBACK;
