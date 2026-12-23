-- Rollback for 20261223140000_notification_params.sql (#449).
--
-- Restores the five notification triggers to the bodies they had before the migration, verbatim apart
-- from the search_path clause, which is kept inline because the pin migration
-- (20261211200000_pin_search_path_secdef.sql) put it there with an ALTER and a bare CREATE OR REPLACE
-- would silently take it away again.
--
-- Then drops `params`. Nothing is lost that is not already in the row: every writer below still writes
-- `title` and `message` in the same statement, so each notification keeps its complete sentence. What
-- does go is the structured copy the client prefers — so the app half has to go back with this, or the
-- client will render the fallback for every new row instead of the catalog sentence. That is a
-- degradation, not a corruption: the fallback path is the one old rows already use.
--
-- Functions first, then the column: dropping the column while a function still names it would leave
-- five triggers that fail on the next insert.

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

  INSERT INTO notifications (user_id, actor_id, type, title, message, link)
  VALUES (
    NEW.user_id,
    v_expense.paid_by,
    'expense',
    'New Expense Added 💸',
    v_payer_name || ' added "' || v_expense.name || '" — you owe ' || NEW.amount || ' ' || COALESCE(v_expense.currency, 'USD'),
    '/dashboard/groups/' || v_expense.group_id
  );

  RETURN NEW;
END;
$function$;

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

    INSERT INTO notifications (user_id, actor_id, type, title, message, link)
    VALUES (
      NEW.requester_id,
      NEW.receiver_id,
      'friend_request',
      'Friend Request Accepted! 🎉',
      v_accepter_name || ' accepted your friend request.',
      '/dashboard/profile/' || NEW.receiver_id
    );
  END IF;

  RETURN NEW;
END;
$function$;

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

  INSERT INTO notifications (user_id, actor_id, type, title, message, link)
  VALUES (
    NEW.receiver_id,
    NEW.requester_id,
    'friend_request',
    'New Friend Request! 👋',
    v_sender_name || ' sent you a friend request.',
    '/dashboard/profile/' || NEW.requester_id
  );

  RETURN NEW;
END;
$function$;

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

  INSERT INTO notifications (user_id, type, title, message, link)
  VALUES (
    NEW.user_id,
    'group',
    'Added to Group 🤝',
    'You have been added to ' || COALESCE(v_group_name, 'a group') || '.',
    '/dashboard/groups/' || NEW.group_id
  );

  RETURN NEW;
END;
$function$;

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

  INSERT INTO notifications (user_id, actor_id, type, title, message, link)
  VALUES (
    NEW.to_user,
    NEW.from_user,
    'settlement',
    'Payment Confirmation Needed 🤝',
    v_sender_name || ' sent you ' || NEW.amount || ' ' || COALESCE(v_currency, 'USD') || ' in ' || COALESCE(v_group_name, 'a group') || '.',
    '/dashboard/groups/' || NEW.group_id
  );

  RETURN NEW;
END;
$function$;

ALTER TABLE public.notifications
  DROP COLUMN IF EXISTS params;
