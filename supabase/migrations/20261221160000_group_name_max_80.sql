-- [DB] #296, the database half: the column stops accepting a group name the app already refuses.
--
-- THE GAP. Three places held a maximum for a group name and two of them disagreed:
--
--   * `groups.name` carried `group_name_length` - `char_length(name) BETWEEN 1 AND 100` - the column's
--     limit, from the original schema;
--   * `create_group` refuses `char_length(v_name) > 80`;
--   * the app's `GROUP_NAME_MAX_LENGTH` is 80, the create form caps its input there, and #405 made
--     `groupSettingsSchema` read the same constant instead of carrying its own 100.
--
-- So the column accepted 81 to 100 characters that no app path would ever write, and the only way to
-- reach that band was to write around the function. LEAD ruled on 21 Dec that 80 is canonical - it is
-- the shipped product behaviour - so the column comes down to it rather than the function going up.
--
-- LOWERING A CHECK IS A DATA CHANGE, WHICH IS WHY THE PREFLIGHT COMES FIRST. A row of 81 to 100
-- characters would make this migration refuse rather than truncate or delete somebody's group name.
-- Measured read-only on Dev `clrkvpzkfjpkphscdidy` on 21 Dec, before writing this: 13 groups, every
-- name 1 to 80 characters, **0** in the 81-100 band, 0 above 100, longest name 27 characters. The
-- preflight below re-runs that count at install time on whatever database it is applied to, because
-- Dev's number says nothing about Production's.
--
-- WHAT THIS DOES NOT DO. It rewrites nothing: no UPDATE, no truncation, no renaming. A name in the
-- band stops the install with its count in the error, and what those names should become belongs to
-- whoever owns the data.
--
-- THREE PLACES, ONE NUMBER, AND THEY HAVE TO MOVE TOGETHER. The lesson from #382's drift, in one
-- sentence: this number now lives in this constraint, in `create_group`'s `> 80`, and in
-- `GROUP_NAME_MAX_LENGTH` in the app, so changing it is a three-file change - a migration that
-- redefines the constraint, a migration that redefines the function, and the constant with the form
-- and the schemas that read it. `tests/group-name-limit.test.ts` (#405) pins the app half to the
-- function's text; nothing can pin either to a live column, which is what this migration is for.

-- ── Preflight: refuse to install over rows the new limit would refuse ─────────────────────────────
DO $$
DECLARE
  v_too_long bigint;
  v_longest integer;
BEGIN
  SELECT count(*), coalesce(max(char_length(name)), 0)
    INTO v_too_long, v_longest
  FROM public.groups
  WHERE char_length(name) > 80;

  IF v_too_long > 0 THEN
    RAISE EXCEPTION
      'refusing to lower the group-name limit: % group(s) already hold a name longer than 80 characters (longest is %)',
      v_too_long, v_longest
      USING HINT = 'Nothing has been changed. Those names keep their length until their owner decides what they should become; this migration does not truncate or rename an existing group.';
  END IF;
END $$;

-- ── The column comes down to the app's limit ──────────────────────────────────────────────────────
ALTER TABLE public.groups DROP CONSTRAINT group_name_length;

ALTER TABLE public.groups
  ADD CONSTRAINT group_name_length
  CHECK (char_length(name) >= 1 AND char_length(name) <= 80);

COMMENT ON CONSTRAINT group_name_length ON public.groups IS
  '#296: 1 to 80 characters, matching create_group''s refusal above 80 and the app''s GROUP_NAME_MAX_LENGTH (lib/validations.ts, read by the create form and by groupSettingsSchema since #405). Changing this number is a three-file change: this constraint, the function, and the constant.';
