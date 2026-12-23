-- [DB] #449: a notification carries its own parameters, so its sentence can be written in the
-- reader's language at render time instead of in the language of whoever wrote the row.
--
-- WHAT WAS WRONG. Every notification stores finished English sentences in `title` and `message`, and
-- the client renders them verbatim. An Arabic reader therefore gets an English sentence in the middle
-- of an Arabic page, laid out in a right-to-left paragraph, which also puts the full stop at the start
-- of the line. Nothing on the row says what the sentence is *about*, so nothing can re-write it.
--
-- WHAT THIS DOES. One column, `params`, holding the facts the sentence is made of: who, how much, in
-- which currency, in which group. The sentence itself becomes a catalog lookup keyed by `type` plus
-- `params.event`, which the client resolves in the reader's locale. `title` and `message` keep being
-- written exactly as they are today, in the same transaction, so every row still carries a complete
-- readable sentence and this change can be rolled back without losing anything.
--
-- WHY `params.event`. `type` alone cannot pick the sentence: `friend_request` covers both "sent you a
-- friend request" and "accepted your friend request", written by two different triggers. The variant
-- lives in `params.event` rather than in `type` because the client's icon switch and its inline
-- accept/decline actions both key off `type`, and splitting the type would break both.
--
-- WHY jsonb ON THE TABLE, NOT NULL, DEFAULT '{}'. Five types carry five different sets of facts; as
-- columns that is five mostly-null columns per row. A side table would buy a second foreign key and a
-- second policy for data that is 1:1 and a handful of keys. NOT NULL with an empty-object default is
-- what makes the cutover explicit: `params = '{}'` means "written before this migration", and the
-- client renders that row's stored `title`/`message` — which is exactly what it renders today.
--
-- WHY THE AMOUNT IS TEXT. `jsonb_build_object` with a numeric produces a JSON number, which arrives in
-- JavaScript as a float. Money here is numeric with a per-currency scale, and the app already has a
-- formatter that takes the stored amount as text (`formatStoredAmount`), so the amount goes in as the
-- exact database text and never passes through a float.
--
-- NO BACKFILL, DELIBERATELY. Rows written before this migration keep `params = '{}'` and keep
-- rendering their stored English sentence. Extracting the amount and the payer back out of that prose
-- would mean writing a money-adjacent field from a regex: on the 1,322 expense rows in Dev a strict
-- pattern matches 1,312, so one row in 125 is already a shape nobody predicted, and a display name
-- containing `added "` would mis-capture on rows that do match. The fallback path is needed anyway for
-- an unknown type, so the cutover costs no extra branch.
--
-- GRANTS. These five functions are trigger functions: they are invoked by their triggers, never by a
-- client, and they carry the default ACL. `CREATE OR REPLACE FUNCTION` preserves the ACL, so this
-- migration states no GRANT or REVOKE — the only way to change the ACL here would be to change it on
-- purpose. What it does state, because it would otherwise be silently lost, is the search_path pin:
-- `20261211200000_pin_search_path_secdef.sql` pinned these five with a dynamic ALTER, and a
-- `CREATE OR REPLACE` that omits the clause drops the pin. Every rewrite below carries it inline, and
-- the guard at the end of this file fails the apply if any of the five is left unpinned.

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass
      AND conname = 'notifications_params_object'
  ) THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_params_object
      CHECK (jsonb_typeof(params) = 'object');
  END IF;
END
$$;

COMMENT ON COLUMN public.notifications.params IS
  'Render-time parameters for this notification, keyed by type (and by params.event within a type). An empty object means the row was written before #449: render its stored title/message instead.';

-- 1. An expense was added, and this member owes their share of it.
CREATE OR REPLACE FUNCTION public.trg_notify_expense_split()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expense RECORD;
  v_payer_name TEXT;
BEGIN
  -- Get expense details + group currency
  SELECT e.id, e.name, e.amount, e.paid_by, e.group_id, g.currency
    INTO v_expense
    FROM expenses e
    JOIN groups g ON g.id = e.group_id
    WHERE e.id = NEW.expense_id;

  -- Don't notify the payer about their own expense
  IF v_expense.paid_by = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(display_name, full_name, username, 'Someone')
    INTO v_payer_name
    FROM profiles WHERE id = v_expense.paid_by;

  -- `params` and `message` are built from the same values in the same statement, so the sentence and
  -- the facts behind it cannot disagree. `amount` is what this member owes, which is what the message
  -- says, not the expense total.
  INSERT INTO notifications (user_id, actor_id, type, title, message, link, params)
  VALUES (
    NEW.user_id,
    v_expense.paid_by,
    'expense',
    'New Expense Added 💸',
    v_payer_name || ' added "' || v_expense.name || '" — you owe ' || NEW.amount || ' ' || COALESCE(v_expense.currency, 'USD'),
    '/dashboard/groups/' || v_expense.group_id,
    jsonb_build_object(
      'event',        'expense_added',
      'payer_name',   v_payer_name,
      'expense_name', v_expense.name,
      'amount',       NEW.amount::text,
      'currency',     COALESCE(v_expense.currency, 'USD'),
      'group_id',     v_expense.group_id
    )
  );

  RETURN NEW;
END;
$function$;

-- 2. Someone accepted your friend request.
CREATE OR REPLACE FUNCTION public.trg_notify_friend_accepted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_accepter_name TEXT;
BEGIN
  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    SELECT COALESCE(display_name, full_name, username, 'Someone')
      INTO v_accepter_name
      FROM profiles WHERE id = NEW.receiver_id;

    INSERT INTO notifications (user_id, actor_id, type, title, message, link, params)
    VALUES (
      NEW.requester_id,
      NEW.receiver_id,
      'friend_request',
      'Friend Request Accepted! 🎉',
      v_accepter_name || ' accepted your friend request.',
      '/dashboard/profile/' || NEW.receiver_id,
      jsonb_build_object(
        'event',      'friend_request_accepted',
        'actor_name', v_accepter_name,
        'profile_id', NEW.receiver_id
      )
    );
  END IF;

  RETURN NEW;
END;
$function$;

-- 3. Someone sent you a friend request.
CREATE OR REPLACE FUNCTION public.trg_notify_friend_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_sender_name TEXT;
BEGIN
  SELECT COALESCE(display_name, full_name, username, 'Someone')
    INTO v_sender_name
    FROM profiles WHERE id = NEW.requester_id;

  INSERT INTO notifications (user_id, actor_id, type, title, message, link, params)
  VALUES (
    NEW.receiver_id,
    NEW.requester_id,
    'friend_request',
    'New Friend Request! 👋',
    v_sender_name || ' sent you a friend request.',
    '/dashboard/profile/' || NEW.requester_id,
    jsonb_build_object(
      'event',      'friend_request_sent',
      'actor_name', v_sender_name,
      'profile_id', NEW.requester_id
    )
  );

  RETURN NEW;
END;
$function$;

-- 4. You were added to a group.
CREATE OR REPLACE FUNCTION public.trg_notify_member_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_group_name TEXT;
BEGIN
  SELECT name INTO v_group_name
    FROM groups WHERE id = NEW.group_id;

  -- `group_name` carries the group's real name. It cannot be null while `group_members.group_id`
  -- holds its foreign key, so no client rule is needed for a missing one; the message keeps its own
  -- "a group" fallback only because that sentence predates this migration and does not change.
  INSERT INTO notifications (user_id, type, title, message, link, params)
  VALUES (
    NEW.user_id,
    'group',
    'Added to Group 🤝',
    'You have been added to ' || COALESCE(v_group_name, 'a group') || '.',
    '/dashboard/groups/' || NEW.group_id,
    jsonb_build_object(
      'event',      'member_added',
      'group_name', v_group_name,
      'group_id',   NEW.group_id
    )
  );

  RETURN NEW;
END;
$function$;

-- 5. Someone recorded a settlement to you and is waiting for you to confirm it.
CREATE OR REPLACE FUNCTION public.trg_notify_settlement_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_sender_name TEXT;
  v_group_name TEXT;
  v_currency TEXT;
BEGIN
  SELECT COALESCE(display_name, full_name, username, 'Someone')
    INTO v_sender_name
    FROM profiles WHERE id = NEW.from_user;

  SELECT name, currency
    INTO v_group_name, v_currency
    FROM groups WHERE id = NEW.group_id;

  INSERT INTO notifications (user_id, actor_id, type, title, message, link, params)
  VALUES (
    NEW.to_user,
    NEW.from_user,
    'settlement',
    'Payment Confirmation Needed 🤝',
    v_sender_name || ' sent you ' || NEW.amount || ' ' || COALESCE(v_currency, 'USD') || ' in ' || COALESCE(v_group_name, 'a group') || '.',
    '/dashboard/groups/' || NEW.group_id,
    jsonb_build_object(
      'event',      'settlement_requested',
      'sender_name', v_sender_name,
      'amount',     NEW.amount::text,
      'currency',   COALESCE(v_currency, 'USD'),
      'group_name', v_group_name,
      'group_id',   NEW.group_id
    )
  );

  RETURN NEW;
END;
$function$;

-- Guard: this migration rewrote five SECURITY DEFINER functions, and the pin migration that put
-- search_path on them has already run. A rewrite that dropped the clause would leave them unpinned
-- until somebody noticed, so the apply fails here instead.
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_missing
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'trg_notify_expense_split',
      'trg_notify_friend_accepted',
      'trg_notify_friend_request',
      'trg_notify_member_added',
      'trg_notify_settlement_created'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS c
      WHERE c LIKE 'search_path=%public%pg_temp%'
    );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'notification params: these SECURITY DEFINER triggers are not pinned to (public, pg_temp): %', v_missing;
  END IF;
END
$$;
