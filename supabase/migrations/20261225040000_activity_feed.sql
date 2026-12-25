-- [DB] #662: the read behind the activity page - one page of a group's log, or of every group the
-- caller belongs to, with a settlement's steps collapsed to its latest one.
--
-- WHY A FUNCTION AND NOT A VIEW. Two of the arguments cannot be columns of a view: `_as_of`, the
-- snapshot every page is bounded to, and the keyset pair `(_before, _before_id)`. A view would leave
-- both to the client - a session GUC, or a filter the client applies - and a snapshot the client
-- chooses is not a snapshot. The cost of the choice is that the function is not indexable as a whole;
-- the plan below is one index scan on the existing `idx_activity_log_group_created` plus a sort.
--
-- THE SNAPSHOT IS WHY THE COLLAPSE IS CORRECT ACROSS PAGES. A settlement writes three rows (recorded,
-- initiated, then approved or rejected or deleted) and the feed shows one: the latest step, which is
-- also the cursor's anchor. If a settlement takes a new step between page 1 and page 2, the new row
-- would move the anchor forward and the settlement would either reappear or vanish from page 2. Bounding
-- every page to the first page's `as_of` means a later step cannot enter the snapshot at all, so the
-- anchor each page sees is the same anchor. That is the whole reason `as_of` is an argument rather than
-- `now()` read per call, and why the client mints it on page one and passes it back.
--
-- THE COLLAPSE KEY IS NOT `metadata->>'settlement_id'`. Non-settlement rows have no such key, so a bare
-- `DISTINCT ON (metadata->>'settlement_id')` would fold every expense and member event into one NULL
-- bucket and the feed would show a single row for the whole history. The key is
-- `coalesce(metadata->>'settlement_id', id::text)` over the settlement actions only, so a non-settlement
-- row is keyed by its own id and passes through untouched - which is also what makes the 58
-- client-written `settlement_initiated` rows on Dev, which carry no `settlement_id` at all, come through
-- individually instead of collapsing together.
--
-- KEYSET ON THE ANCHOR, NOT ON THE SETTLEMENT. The cursor is `(created_at, id)` of the anchor row, and
-- both halves come from the same `activity_log` row, so the tiebreak compares two activity ids. Ordering
-- by a settlement id against an activity id would compare two different id spaces and page unstably.
--
-- WHAT THIS DOES NOT RETURN, AND WHY. There is no currency column and no day bucket. Currency is read by
-- the app from `metadata->>'currency'`, which `20261225030000` (the settlement-currency stamp, PR #665)
-- fills for settlement rows the same way the expense triggers have always filled it; a row written before
-- that stamp carries none, and the app omits the amount for it rather than labelling history with the
-- group's present currency. This function does not fill the gap, because a guess here would be
-- indistinguishable from a fact one layer up. Day headings are the client's: `created_at` is a
-- `timestamptz` and only the viewer knows their zone.
--
-- COST, STATED. The keyset filter is applied AFTER the collapse, because filtering first would let an
-- older step of a settlement surface as a page's first row. So each page collapses the group's whole log
-- up to `as_of` and then takes the page - an index scan plus a sort over the group's log, not over the
-- table. On Dev the largest group's log is 488 rows, so this is a page render's work, not a report's. If
-- a group's log ever reaches five figures this needs a materialised "latest step" table or a generated
-- column, and this comment is the marker for that day; the numbers are in the PR.
--
-- VISIBILITY IS THE CALLER'S. SECURITY INVOKER, so the RLS policy that already governs this table
-- (`activity_log_select_members`, `was_member_of(group_id, auth.uid())`) decides what is visible. The
-- explicit membership check below is not the security boundary - it is there so a stranger gets a
-- sentence instead of a silent empty page.

-- THREE DECISIONS A FUTURE READER IS MOST LIKELY TO UNDO, AND WHY NOT TO.
--
--   1. `RETURNS jsonb`, not `RETURNS TABLE`. The caller is `hooks/use-activity-feed.ts`, which casts
--      `supabase.rpc(...)`'s `data` to `{ as_of, rows }`. A set-returning function comes back as an
--      array, so `page.rows` would be undefined on every page and the surface would render empty with
--      no error - a shape mismatch that looks like an empty feed. The snapshot also has to travel with
--      the rows, and a table return has nowhere to put it.
--   2. `_group_id` NULL means every group the caller can see, not "no group". `/dashboard/activity` is
--      the cross-group surface and its adapter passes `groupId ?? null`. Visibility is the RLS
--      predicate's job (`was_member_of`), so NULL is not a bypass; the explicit check above exists only
--      so a stranger to a NAMED group gets a sentence instead of an empty page.
--   3. NO EXPRESSION INDEX ON `(metadata->>'settlement_id')`, AND NO GENERATED COLUMN. LEAD withdrew it
--      and the reason is worth keeping: such an index would not lead with `group_id`, so it cannot serve
--      the group-scoped scan this function actually runs, and it would be maintained on every insert for
--      a query shape nobody issues. What serves the scan is the index that already exists,
--      `idx_activity_log_group_created (group_id, created_at DESC)`, plus a sort over one group's log.
--      Revisit only with an EXPLAIN and row-growth evidence, not with an intuition; the numbers behind
--      the current decision are in the PR.

CREATE OR REPLACE FUNCTION public.activity_feed(
  _group_id  uuid        DEFAULT NULL,
  _before    timestamptz DEFAULT NULL,
  _before_id uuid        DEFAULT NULL,
  _limit     integer     DEFAULT 20,
  _as_of     timestamptz DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  -- A client may pass an `as_of` back, but never one in the future: the snapshot is the first page's
  -- `now()`, and accepting a later one would let a page see rows the first page could not.
  v_as_of timestamptz := LEAST(coalesce(_as_of, now()), now());
  v_limit integer := LEAST(GREATEST(coalesce(_limit, 20), 1), 100);
  v_rows  jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Both halves of the keyset or neither. `_before` alone used to fall through the row comparison to
  -- NULL, which matched nothing and returned an empty page - and an empty page is how this API says
  -- "that was the last of it". A caller that half-built a cursor would have been told the feed had
  -- ended. Raising is the only answer that cannot be misread.
  IF (_before IS NULL) <> (_before_id IS NULL) THEN
    RAISE EXCEPTION 'activity_feed: the cursor is (_before, _before_id) together or neither'
      USING ERRCODE = '22023',
            DETAIL = format('_before=%s _before_id=%s', coalesce(_before::text, 'null'), coalesce(_before_id::text, 'null')),
            HINT = 'Send both, taken from the last row of the previous page (its created_at and its id), or send neither for the first page.';
  END IF;

  IF _group_id IS NOT NULL AND NOT public.was_member_of(_group_id, v_uid) THEN
    RAISE EXCEPTION 'Not a member of this group' USING ERRCODE = '42501';
  END IF;

  WITH scoped AS (
    SELECT
      al.id,
      al.group_id,
      al.action,
      al.created_at,
      al.metadata,
      -- Settlement actions only. A non-settlement row's key is NULL here and its own id below.
      CASE WHEN al.action IN (
             'settlement_recorded'::public.activity_action,
             'settlement_initiated'::public.activity_action,
             'settlement_approved'::public.activity_action,
             'settlement_rejected'::public.activity_action,
             'settlement_deleted'::public.activity_action
           )
           THEN al.metadata->>'settlement_id'
      END AS settlement_id
    FROM public.activity_log al
    WHERE (_group_id IS NULL OR al.group_id = _group_id)
      AND al.created_at <= v_as_of
  ),
  anchored AS (
    -- One row per settlement - its latest step - and every non-settlement row on its own.
    SELECT DISTINCT ON (coalesce(s.settlement_id, s.id::text))
           s.id, s.group_id, s.action, s.created_at, s.metadata, s.settlement_id
    FROM scoped s
    ORDER BY coalesce(s.settlement_id, s.id::text), s.created_at DESC, s.id DESC
  ),
  page AS (
    SELECT a.*
    FROM anchored a
    WHERE _before IS NULL
       OR (a.created_at, a.id) < (_before, _before_id)
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT v_limit
  )
  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id',            p.id,
               'action',        p.action,
               'created_at',    p.created_at,
               'group_id',      p.group_id,
               'group_name',    g.name,
               'metadata',      p.metadata,
               'settlement_id', p.settlement_id
             )
             ORDER BY p.created_at DESC, p.id DESC
           ),
           '[]'::jsonb
         )
    INTO v_rows
  FROM page p
  LEFT JOIN public.groups g ON g.id = p.group_id;

  RETURN jsonb_build_object('as_of', v_as_of, 'rows', v_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.activity_feed(uuid, timestamptz, uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activity_feed(uuid, timestamptz, uuid, integer, timestamptz) TO authenticated;
