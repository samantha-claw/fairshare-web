-- [DB] Behavioural test for #652: the functions trim what the client trims.
--
-- The defect was invisible by construction: `btrim(x)` strips U+0020 and nothing else, so a trailing
-- tab or no-break space survived the function and was removed by the form, and the value the function
-- measured was one character longer than the value the form measured. This walks all 25 ECMAScript
-- code points through the helper, then through the two functions that use it, because a helper that
-- trims correctly and a call site that does not is still the same bug.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/ecmascript_trim.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- The 25 code points, as a table so a failure names the one that broke.
CREATE TEMP TABLE t_ws (cp int, ch text);
INSERT INTO t_ws VALUES
  (9, E'\u0009'), (10, E'\u000A'), (11, E'\u000B'), (12, E'\u000C'), (13, E'\u000D'),
  (32, E'\u0020'), (160, E'\u00A0'), (5760, E'\u1680'),
  (8192, E'\u2000'), (8193, E'\u2001'), (8194, E'\u2002'), (8195, E'\u2003'),
  (8196, E'\u2004'), (8197, E'\u2005'), (8198, E'\u2006'), (8199, E'\u2007'),
  (8200, E'\u2008'), (8201, E'\u2009'), (8202, E'\u200A'),
  (8232, E'\u2028'), (8233, E'\u2029'), (8239, E'\u202F'), (8287, E'\u205F'),
  (12288, E'\u3000'), (65279, E'\uFEFF');

-- 1. Every one of the 25 is trimmed, on both sides of the value.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT cp, ch FROM t_ws ORDER BY cp LOOP
    IF public.ecmascript_trim(r.ch || 'x' || r.ch) <> 'x' THEN
      RAISE EXCEPTION 'U+% is not trimmed by ecmascript_trim', r.cp;
    END IF;
    -- And a value that is nothing but that character trims to empty.
    IF public.ecmascript_trim(r.ch) <> '' THEN
      RAISE EXCEPTION 'U+% alone does not trim to empty', r.cp;
    END IF;
  END LOOP;
END $$;

-- 2. It does not over-trim: characters that are invisible but not whitespace survive.
DO $$
BEGIN
  IF public.ecmascript_trim(E'\u200Bx\u200B') <> E'\u200Bx\u200B' THEN
    RAISE EXCEPTION 'ZERO WIDTH SPACE was trimmed, which ECMAScript does not do';
  END IF;
  IF public.ecmascript_trim(E'\u00ADx\u00AD') <> E'\u00ADx\u00AD' THEN
    RAISE EXCEPTION 'SOFT HYPHEN was trimmed, which ECMAScript does not do';
  END IF;
  IF public.ecmascript_trim('x') <> 'x' THEN
    RAISE EXCEPTION 'a plain value was changed';
  END IF;
  IF public.ecmascript_trim(NULL) <> '' THEN
    RAISE EXCEPTION 'NULL did not come back as the empty string';
  END IF;
END $$;

-- 3. The three call sites use it: a name and a description with a trailing tab and a trailing NBSP
--    are stored trimmed, and the length the functions measure is the trimmed length.
-- The trigger on auth.users creates the profile, which is why the user row comes first.
DELETE FROM public.groups WHERE owner_id = '11111111-1111-4111-8111-111111111111';
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111111';
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('11111111-1111-4111-8111-111111111111', 'trim_probe@example.test', '{"username":"trim_probe"}')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111"}', true);

-- create_group: the name loses its trailing tab, the description its trailing NBSP.
SELECT public.create_group(E'trimmed name\u0009', E'description\u00A0');

DO $$
DECLARE v_name text; v_desc text;
BEGIN
  SELECT name, description INTO v_name, v_desc
  FROM public.groups WHERE owner_id = '11111111-1111-4111-8111-111111111111'
  ORDER BY created_at DESC LIMIT 1;
  IF v_name <> 'trimmed name' THEN
    RAISE EXCEPTION 'create_group stored the trailing tab: %', to_json(v_name);
  END IF;
  IF v_desc <> 'description' THEN
    RAISE EXCEPTION 'create_group stored the trailing NBSP: %', to_json(v_desc);
  END IF;
END $$;

-- update_group_description: a re-save drops a trailing NBSP that used to be preserved.
SELECT public.update_group_description(
  (SELECT id FROM public.groups WHERE owner_id = '11111111-1111-4111-8111-111111111111' ORDER BY created_at DESC LIMIT 1),
  E're-saved\u00A0'
);

DO $$
DECLARE v_desc text;
BEGIN
  SELECT description INTO v_desc
  FROM public.groups WHERE owner_id = '11111111-1111-4111-8111-111111111111'
  ORDER BY created_at DESC LIMIT 1;
  IF v_desc <> 're-saved' THEN
    RAISE EXCEPTION 'update_group_description kept the trailing NBSP: %', to_json(v_desc);
  END IF;
END $$;

-- 4. The bound is measured after the trim, which is the whole point: 500 characters plus a trailing
--    tab is a legal description, not a 501-character one.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT public.update_group_description(
  (SELECT id FROM public.groups WHERE owner_id = '11111111-1111-4111-8111-111111111111' ORDER BY created_at DESC LIMIT 1),
  repeat('x', 500) || E'\u0009'
);

ROLLBACK;
