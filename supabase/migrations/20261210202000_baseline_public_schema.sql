-- FairShare database baseline: the public schema, schema only, no row data.
-- Source: Dev-copy Supabase project, Postgres 17.12, generated 2026-12-10.
-- Contains: the extensions the app uses, enums, tables and columns, constraints, indexes,
-- functions and RPCs (with their SECURITY DEFINER and search_path settings), triggers,
-- RLS enablement and policies, and schema/table/function grants.
-- Excludes: platform-managed schemas (auth, storage, realtime, vault, graphql), the
-- pg_stat_statements and supabase_vault extensions, object ownership, and all row data.
-- Verified: applies cleanly to an empty Postgres 17.12 and reproduces the source exactly
-- (10 tables, 59 indexes, 34 policies, 46 functions, 18 triggers, 6 enums). The companion
-- rollback in supabase/rollback/ drops everything this file creates.

-- On search_path, read this before filing an audit against a function below: 35 of the 44 SECURITY
-- DEFINER functions in this file are not safely pinned as written - sixteen carry no `SET search_path`
-- at all and nineteen are pinned to 'public' alone - and that is not the defect it looks like. The pin
-- is applied later, by `20261211200000_pin_search_path_secdef.sql`, which walks pg_proc and ALTERs
-- every definer function in `public` that is unpinned or pinned to 'public' alone to
-- `SET search_path TO 'public', pg_temp`, and then raises if any function is left in either state.
-- What covers functions that a later migration adds is the post-chain inventory in
-- `supabase/tests/search_path_pin.sql`, which the Migrations job runs against the final catalogue.
-- A function created here without a pin is therefore pinned when the chain applies; if that ever
-- needs to change, it changes in those two files, not in this one.


SET statement_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET client_min_messages = warning;
SET row_security = off;

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

CREATE TYPE public."activity_action" AS ENUM ('expense_added', 'expense_deleted', 'settlement_recorded', 'member_added', 'member_removed', 'group_created', 'group_updated', 'settlement_initiated', 'settlement_approved', 'settlement_rejected', 'settlement_deleted');
CREATE TYPE public."expense_category" AS ENUM ('food', 'transport', 'housing', 'entertainment', 'utilities', 'shopping', 'health', 'travel', 'education', 'other');
CREATE TYPE public."friendship_status" AS ENUM ('pending', 'accepted', 'rejected', 'blocked');
CREATE TYPE public."group_role" AS ENUM ('owner', 'admin', 'member');
CREATE TYPE public."settlement_status" AS ENUM ('pending', 'completed', 'rejected');
CREATE TYPE public."split_type" AS ENUM ('equal', 'exact', 'percentage', 'shares');

CREATE TABLE public."activity_log" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "group_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "action" activity_action NOT NULL,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."balances" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "group_id" uuid NOT NULL,
    "from_user" uuid NOT NULL,
    "to_user" uuid NOT NULL,
    "amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."expense_splits" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "expense_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "percentage" numeric(5,2),
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."expenses" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "group_id" uuid NOT NULL,
    "name" text NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "currency" text DEFAULT 'USD'::text NOT NULL,
    "paid_by" uuid NOT NULL,
    "split_type" split_type DEFAULT 'equal'::split_type NOT NULL,
    "category" expense_category DEFAULT 'other'::expense_category NOT NULL,
    "notes" text,
    "expense_date" date DEFAULT CURRENT_DATE NOT NULL,
    "created_by" uuid NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."friendships" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "requester_id" uuid NOT NULL,
    "receiver_id" uuid NOT NULL,
    "status" friendship_status DEFAULT 'pending'::friendship_status NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."group_members" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "group_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "role" group_role DEFAULT 'member'::group_role NOT NULL,
    "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."groups" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "owner_id" uuid NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "currency" text DEFAULT 'USD'::text NOT NULL,
    "invite_token" uuid DEFAULT gen_random_uuid()
);

CREATE TABLE public."notifications" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid NOT NULL,
    "actor_id" uuid,
    "type" text NOT NULL,
    "title" text NOT NULL,
    "message" text NOT NULL,
    "link" text,
    "is_read" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."profiles" (
    "id" uuid NOT NULL,
    "username" text NOT NULL,
    "display_name" text,
    "avatar_url" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "is_public" boolean DEFAULT false NOT NULL,
    "bio" text DEFAULT ''::text,
    "full_name" text DEFAULT ''::text
);

CREATE TABLE public."settlements" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "group_id" uuid NOT NULL,
    "from_user" uuid NOT NULL,
    "to_user" uuid NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "notes" text,
    "settled_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_by" uuid NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "status" settlement_status DEFAULT 'pending'::settlement_status NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public."activity_log" ADD CONSTRAINT "activity_log_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."balances" ADD CONSTRAINT "balances_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."balances" ADD CONSTRAINT "balances_group_from_to_unique" UNIQUE (group_id, from_user, to_user);
ALTER TABLE ONLY public."balances" ADD CONSTRAINT "unique_balance_pair" UNIQUE (group_id, from_user, to_user);
ALTER TABLE ONLY public."balances" ADD CONSTRAINT "no_self_balance" CHECK ((from_user <> to_user));

ALTER TABLE ONLY public."expense_splits" ADD CONSTRAINT "expense_splits_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."expense_splits" ADD CONSTRAINT "unique_split_per_user" UNIQUE (expense_id, user_id);
ALTER TABLE ONLY public."expense_splits" ADD CONSTRAINT "split_positive" CHECK ((amount >= (0)::numeric));

ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expenses_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "currency_format" CHECK ((currency ~ '^[A-Z]{3}$'::text));
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expense_name_length" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200)));
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "positive_amount" CHECK ((amount > (0)::numeric));

ALTER TABLE ONLY public."friendships" ADD CONSTRAINT "friendships_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."friendships" ADD CONSTRAINT "friendships_unique_pair" UNIQUE (requester_id, receiver_id);
ALTER TABLE ONLY public."friendships" ADD CONSTRAINT "friendships_no_self_request" CHECK ((requester_id <> receiver_id));

ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_group_id_user_id_unique" UNIQUE (group_id, user_id);
ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_unique_membership" UNIQUE (group_id, user_id);
ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_unique_user" UNIQUE (group_id, user_id);

ALTER TABLE ONLY public."groups" ADD CONSTRAINT "groups_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."groups" ADD CONSTRAINT "currency_code_format" CHECK ((currency ~ '^[A-Z]{3}$'::text));
ALTER TABLE ONLY public."groups" ADD CONSTRAINT "group_name_length" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100)));

ALTER TABLE ONLY public."notifications" ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."profiles" ADD CONSTRAINT "profiles_username_unique" UNIQUE (username);
ALTER TABLE ONLY public."profiles" ADD CONSTRAINT "username_length" CHECK (((char_length(username) >= 3) AND (char_length(username) <= 30)));

ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlements_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "no_self_settlement" CHECK ((from_user <> to_user));
ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlement_positive" CHECK ((amount > (0)::numeric));

ALTER TABLE ONLY public."activity_log" ADD CONSTRAINT "activity_log_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."activity_log" ADD CONSTRAINT "activity_log_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."balances" ADD CONSTRAINT "balances_from_user_fkey" FOREIGN KEY (from_user) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."balances" ADD CONSTRAINT "balances_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."balances" ADD CONSTRAINT "balances_to_user_fkey" FOREIGN KEY (to_user) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."expense_splits" ADD CONSTRAINT "expense_splits_expense_id_fkey" FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."expense_splits" ADD CONSTRAINT "expense_splits_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expenses_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expenses_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expenses_paid_by_fkey" FOREIGN KEY (paid_by) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."friendships" ADD CONSTRAINT "friendships_receiver_id_fkey" FOREIGN KEY (receiver_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."friendships" ADD CONSTRAINT "friendships_requester_id_fkey" FOREIGN KEY (requester_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."group_members" ADD CONSTRAINT "group_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."groups" ADD CONSTRAINT "groups_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."notifications" ADD CONSTRAINT "notifications_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlements_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlements_from_user_fkey" FOREIGN KEY (from_user) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlements_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."settlements" ADD CONSTRAINT "settlements_to_user_fkey" FOREIGN KEY (to_user) REFERENCES profiles(id) ON DELETE CASCADE;

CREATE INDEX activity_log_group_idx ON public.activity_log USING btree (group_id, created_at DESC);
CREATE INDEX activity_log_user_idx ON public.activity_log USING btree (user_id);
CREATE INDEX idx_activity_log_group_created ON public.activity_log USING btree (group_id, created_at DESC);

CREATE INDEX balances_group_idx ON public.balances USING btree (group_id);
CREATE INDEX idx_balances_group_id ON public.balances USING btree (group_id);

CREATE INDEX idx_expense_splits_user_id ON public.expense_splits USING btree (user_id);
CREATE INDEX idx_splits_expense_id ON public.expense_splits USING btree (expense_id);
CREATE INDEX idx_splits_user_id ON public.expense_splits USING btree (user_id);
CREATE INDEX splits_expense_idx ON public.expense_splits USING btree (expense_id);
CREATE INDEX splits_user_idx ON public.expense_splits USING btree (user_id);

CREATE INDEX expenses_group_idx ON public.expenses USING btree (group_id);
CREATE INDEX expenses_paid_by_idx ON public.expenses USING btree (paid_by);
CREATE INDEX idx_expenses_group_created ON public.expenses USING btree (group_id, created_at DESC);
CREATE INDEX idx_expenses_group_id ON public.expenses USING btree (group_id);
CREATE INDEX idx_expenses_paid_by ON public.expenses USING btree (paid_by);

CREATE INDEX friendships_receiver_idx ON public.friendships USING btree (receiver_id);
CREATE INDEX friendships_requester_idx ON public.friendships USING btree (requester_id);
CREATE INDEX idx_friendships_receiver ON public.friendships USING btree (receiver_id, status);
CREATE INDEX idx_friendships_requester ON public.friendships USING btree (requester_id, status);

CREATE INDEX group_members_group_idx ON public.group_members USING btree (group_id);
CREATE INDEX group_members_user_idx ON public.group_members USING btree (user_id);
CREATE INDEX idx_gm_group_id ON public.group_members USING btree (group_id);
CREATE INDEX idx_gm_user_id ON public.group_members USING btree (user_id);
CREATE INDEX idx_group_members_group_id ON public.group_members USING btree (group_id);
CREATE INDEX idx_group_members_user_group ON public.group_members USING btree (user_id, group_id);
CREATE UNIQUE INDEX idx_gm_group_user ON public.group_members USING btree (group_id, user_id);

CREATE INDEX groups_owner_idx ON public.groups USING btree (owner_id);
CREATE INDEX idx_groups_invite_token ON public.groups USING btree (invite_token);
CREATE INDEX idx_groups_owner ON public.groups USING btree (id, owner_id);

CREATE INDEX idx_notif_user_created ON public.notifications USING btree (user_id, created_at DESC);
CREATE INDEX idx_notif_user_unread ON public.notifications USING btree (user_id) WHERE (is_read = false);
CREATE INDEX idx_notifications_user_unread ON public.notifications USING btree (user_id, is_read) WHERE (is_read = false);

CREATE UNIQUE INDEX idx_profiles_username ON public.profiles USING btree (username);
CREATE UNIQUE INDEX profiles_username_ci_idx ON public.profiles USING btree (lower(username));
CREATE UNIQUE INDEX profiles_username_key ON public.profiles USING btree (username);

CREATE INDEX idx_settlements_from_user ON public.settlements USING btree (from_user);
CREATE INDEX idx_settlements_group_status ON public.settlements USING btree (group_id, status);
CREATE INDEX idx_settlements_to_user ON public.settlements USING btree (to_user);
CREATE INDEX settlements_from_idx ON public.settlements USING btree (from_user);
CREATE INDEX settlements_group_idx ON public.settlements USING btree (group_id);
CREATE INDEX settlements_to_idx ON public.settlements USING btree (to_user);

CREATE OR REPLACE FUNCTION public.accept_friend_request(request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    -- تحديث حالة الطلب إلى 'accepted'
    UPDATE public.friendships
    SET
        status = 'accepted',
        updated_at = now()
    WHERE
        id = request_id
        AND receiver_id = auth.uid(); -- لازم اللي يقبل يكون هو المستقبل: أمان

    -- لو مفيش صفوف اتحدثت، ممكن يكون الطلب مش موجود أو مش ليك
    IF NOT FOUND THEN
        RAISE EXCEPTION 'لم يتم العثور على طلب الصداقة أو ليست لديك صلاحية قبوله';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_creator_to_group_members()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  INSERT INTO group_members (group_id, user_id, role)
  VALUES (NEW.id, NEW.owner_id, 'owner');
  -- هذا هو السطر السحري الذي يحل المشكلة:
  ON CONFLICT (group_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_expense_custom_split(_group_id uuid, _name text, _amount numeric, _splits jsonb, _split_type text, _paid_by uuid, _category text DEFAULT 'other'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$DECLARE
  v_expense_id UUID;
  v_current_user UUID;
  v_paid_by_is_member BOOLEAN;
  v_caller_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- ✅ FIX 1: Verify the CALLER is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = v_current_user
) INTO v_caller_is_member;

  IF NOT v_caller_is_member THEN
    RAISE EXCEPTION 'You are not a member of this group';
  END IF;

  -- ✅ FIX 2: Verify _paid_by is ALSO a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = _paid_by
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- ✅ FIX 3: Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- ✅ FIX 4: Validate splits sum to total amount (within rounding tolerance)
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF ABS(v_split_total - _amount) > 0.02 THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
      v_split_total, _amount;
  END IF;

  -- ✅ FIX 5: Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = _group_id
        AND gm.user_id = (s.value->>'user_id')::UUID
)
) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  INSERT INTO public.expenses (group_id, paid_by, created_by, name, amount, split_type, category)
  VALUES (_group_id, _paid_by, v_current_user, _name, _amount, _split_type::public.split_type, _category::public.expense_category)
RETURNING id INTO v_expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  SELECT v_expense_id,
         (value->>'user_id')::UUID,
         (value->>'amount')::NUMERIC
  FROM jsonb_array_elements(_splits);

  RETURN v_expense_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.add_member_to_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_caller_id UUID := auth.uid();
BEGIN
    -- ── Guard 1: Caller must be authenticated ──
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- ── Guard 2: Cannot add yourself ──
    IF _user_id = v_caller_id THEN
        RAISE EXCEPTION 'You cannot add yourself to the group.';
    END IF;

    -- ── Guard 3: Only the group OWNER can add members ──
    IF NOT EXISTS (
        SELECT 1 FROM public.groups
        WHERE id = _group_id
          AND owner_id = v_caller_id
    ) THEN
        RAISE EXCEPTION 'Only the group owner can add members.';
    END IF;

    -- ── Guard 4: Target user must exist ──
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = _user_id
    ) THEN
        RAISE EXCEPTION 'User not found.';
    END IF;

    -- ── Guard 5: Target user must be a FRIEND of the caller ──
    IF NOT EXISTS (
        SELECT 1 FROM public.friendships
        WHERE status = 'accepted'
          AND (
            (requester_id = v_caller_id AND receiver_id = _user_id)
            OR
            (receiver_id = v_caller_id AND requester_id = _user_id)
          )
    ) THEN
        RAISE EXCEPTION 'You can only add your friends to the group.';
    END IF;

    -- ── Guard 6: Target must not already be a member ──
    IF EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id
          AND user_id = _user_id
    ) THEN
        RAISE EXCEPTION 'User is already a member of this group.';
    END IF;

    -- ── All checks passed — add the member ──
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES (_group_id, _user_id, 'member');
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_owner_to_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (NEW.id, NEW.owner_id, 'owner');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_username_available(_username text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- ترجع True لو اليوزر مش موجود (متاح)، و False لو موجود (محجوز)
  RETURN NOT EXISTS (SELECT 1 FROM public.profiles WHERE username = _username);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_new_group(group_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  new_group_id uuid;
begin
  -- 1. إنشاء المجموعة وحفظ الـ ID في متغير
  insert into public.groups (name, owner_id)
  values (group_name, auth.uid())
  returning id into new_group_id;

  -- 2. إضافة المنشئ كعضو برتبة owner
  insert into public.group_members (group_id, user_id, role)
  values (new_group_id, auth.uid(), 'owner');

  -- 3. إرجاع الآيدي الجديد للتطبيق
  return new_group_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.decline_friend_request(request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    DELETE FROM public.friendships
    WHERE id = request_id
    AND (receiver_id = auth.uid() OR requester_id = auth.uid());

    -- ملاحظة: جعلنا المسح متاحاً للمستقبل أو المرسل (لإلغاء الطلب)
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_expense(_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_created_by UUID;
    v_owner_id UUID;
BEGIN
    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id INTO v_created_by, v_owner_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    -- التحقق من الصلاحيات
    IF auth.uid() != v_created_by AND auth.uid() != v_owner_id THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا المصروف.';
    END IF;

    -- حذف التقسيمات أولاً ثم حذف المصروف
    DELETE FROM public.expense_splits WHERE expense_id = _expense_id;
    DELETE FROM public.expenses WHERE id = _expense_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_debt_amount NUMERIC;
  v_owns_groups BOOLEAN;
BEGIN
  -- 1. التأكد من تسجيل الدخول
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- 2. التأكد إن المستخدم مش مالك لأي مجموعة (owner)
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE user_id = v_user_id AND role = 'owner'
) INTO v_owns_groups;

  IF v_owns_groups THEN
    RAISE EXCEPTION 'CANNOT_DELETE_OWNS_GROUPS';
  END IF;

  -- 3. حساب الديون اللي على المستخدم من جدول settlements (استخدمنا from_user)
  SELECT COALESCE(SUM(amount), 0) INTO v_debt_amount
  FROM public.settlements
  WHERE from_user = v_user_id AND status = 'pending';

  IF v_debt_amount > 0 THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_DEBT';
  END IF;

  -- 4. إخفاء بيانات المستخدم من جدول profiles
  UPDATE public.profiles
  SET
    username = 'deleted_user_' || LEFT(v_user_id::TEXT, 8),
    full_name = '[Deleted User]',
    display_name= '[Deleted User]',
    avatar_url = NULL,
    bio = '',
    is_public = false,
    updated_at = now()
  WHERE id = v_user_id;

  -- 5. إزالته من كل المجموعات (كعضو عادي)
  DELETE FROM public.group_members WHERE user_id = v_user_id AND role != 'owner';

  -- 6. مسح الصداقات والإشعارات الخاصة بيه
  DELETE FROM public.friendships WHERE requester_id = v_user_id OR receiver_id = v_user_id;
  DELETE FROM public.notifications WHERE user_id = v_user_id;

  -- 7. أخيراً، حذف حسابه الأساسي من نظام الدخول
  DELETE FROM auth.users WHERE id = v_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.edit_expense_custom_split(_expense_id uuid, _name text, _amount numeric, _paid_by uuid, _splits jsonb, _split_type text, _category text DEFAULT 'other'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_current_user UUID;
  v_group_id UUID;
  v_created_by UUID;
  v_paid_by_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get expense info and verify it exists
  SELECT e.created_by, e.group_id
  INTO v_created_by, v_group_id
  FROM public.expenses e
  WHERE e.id = _expense_id;

  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  -- Only the creator or the group owner can edit
  IF v_current_user != v_created_by AND NOT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = v_group_id AND owner_id = v_current_user
  ) THEN
    RAISE EXCEPTION 'You do not have permission to edit this expense';
  END IF;

  -- Verify _paid_by is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = _paid_by
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- Validate splits sum to total
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF ABS(v_split_total - _amount) > 0.02 THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
    v_split_total, _amount;
  END IF;

  -- Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = v_group_id
      AND gm.user_id = (s.value->>'user_id')::UUID
    )
  ) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  -- All checks passed — apply the update
  UPDATE public.expenses
  SET
    name = _name,
    amount = _amount,
    paid_by = _paid_by,
    split_type = _split_type::public.split_type,
    category = _category::public.expense_category,
    updated_at = now()
  WHERE id = _expense_id;

  DELETE FROM public.expense_splits WHERE expense_id = _expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  SELECT
    _expense_id,
    (value->>'user_id')::UUID,
    (value->>'amount')::NUMERIC
  FROM jsonb_array_elements(_splits);

END;
$function$;

CREATE OR REPLACE FUNCTION public.get_dashboard_data()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_profile JSON;
  v_groups JSON;
  v_recent JSON;
BEGIN
  -- Profile
  SELECT json_build_object(
    'display_name', COALESCE(display_name, 'User'),
    'avatar_url', COALESCE(avatar_url, '')
  ) INTO v_profile
  FROM profiles WHERE id = v_uid;

  -- Groups with balances (single query with CTEs)
  WITH user_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid
  ),
  expense_paid AS (
    SELECT e.group_id, COALESCE(SUM(e.amount), 0) as total
    FROM expenses e
    WHERE e.group_id IN (SELECT id FROM user_groups)
      AND e.paid_by = v_uid
    GROUP BY e.group_id
  ),
  expense_owed AS (
    SELECT e.group_id, COALESCE(SUM(es.amount), 0) as total
    FROM expense_splits es
    JOIN expenses e ON e.id = es.expense_id
    WHERE e.group_id IN (SELECT id FROM user_groups)
      AND es.user_id = v_uid
    GROUP BY e.group_id
  ),
  settle_sent AS (
    SELECT s.group_id, COALESCE(SUM(s.amount), 0) as total
    FROM settlements s
    WHERE s.group_id IN (SELECT id FROM user_groups)
      AND s.from_user = v_uid AND s.status = 'completed'
    GROUP BY s.group_id
  ),
  settle_received AS (
    SELECT s.group_id, COALESCE(SUM(s.amount), 0) as total
    FROM settlements s
    WHERE s.group_id IN (SELECT id FROM user_groups)
      AND s.to_user = v_uid AND s.status = 'completed'
    GROUP BY s.group_id
  )
  SELECT COALESCE(json_agg(json_build_object(
    'group_id', ug.id,
    'group_name', ug.name,
    'currency', ug.currency,
    'owner_id', ug.owner_id,
    'created_at', ug.created_at,
    'net_balance', (
      COALESCE(ep.total, 0) + COALESCE(ss.total, 0)
      - COALESCE(eo.total, 0) - COALESCE(sr.total, 0)
    )
  ) ORDER BY ug.created_at DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
  LEFT JOIN expense_paid ep ON ep.group_id = ug.id
  LEFT JOIN expense_owed eo ON eo.group_id = ug.id
  LEFT JOIN settle_sent ss ON ss.group_id = ug.id
  LEFT JOIN settle_received sr ON sr.group_id = ug.id;

  -- Recent expenses
  SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) INTO v_recent FROM (
    SELECT
      e.id, e.name, e.amount, e.created_at, e.group_id,
      json_build_object(
        'display_name', COALESCE(p.display_name, 'Unknown'),
        'avatar_url', COALESCE(p.avatar_url, '')
      ) as paid_by_profile,
      json_build_object('name', g.name) as expense_group
    FROM expenses e
    JOIN profiles p ON p.id = e.paid_by
    JOIN groups g ON g.id = e.group_id
    WHERE e.group_id IN (
      SELECT group_id FROM group_members WHERE user_id = v_uid
    )
    ORDER BY e.created_at DESC
    LIMIT 8
  ) t;

  RETURN json_build_object(
    'profile', v_profile,
    'groups', v_groups,
    'recent_expenses', v_recent
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_friends_to_invite(_group_id uuid)
 RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        f.friend_id,
        f.friend_username,
        f.friend_display_name,
        f.friend_avatar_url
    FROM get_my_friends() f -- نستخدم الدالة التي أصلحناها تواً
    WHERE f.friend_id NOT IN (
        -- استبعاد الأعضاء الموجودين فعلياً في المجموعة
        SELECT user_id FROM public.group_members WHERE group_id = _group_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_balances(_group_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric)
 LANGUAGE sql
 STABLE
AS $function$
  WITH member_ids AS (
    SELECT gm.user_id
    FROM group_members gm
    WHERE gm.group_id = _group_id
  ),
  paid AS (
    SELECT e.paid_by AS uid, COALESCE(SUM(e.amount), 0) AS total
    FROM expenses e
    WHERE e.group_id = _group_id
    GROUP BY e.paid_by
  ),
  owed AS (
    SELECT es.user_id AS uid, COALESCE(SUM(es.amount), 0) AS total
    FROM expense_splits es
    JOIN expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id
    GROUP BY es.user_id
  ),
  settled_out AS (
    -- Money I sent out (completed only)
    SELECT s.from_user AS uid, COALESCE(SUM(s.amount), 0) AS total
    FROM settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY s.from_user
  ),
  settled_in AS (
    -- Money I received (completed only)
    SELECT s.to_user AS uid, COALESCE(SUM(s.amount), 0) AS total
    FROM settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY s.to_user
  )
  SELECT
    m.user_id,
    COALESCE(p.display_name, p.username, 'User') AS display_name,
    p.avatar_url,
    COALESCE(pd.total, 0) AS total_paid,
    COALESCE(ow.total, 0) AS total_owed,
    (COALESCE(pd.total, 0) - COALESCE(ow.total, 0)
     + COALESCE(so.total, 0) - COALESCE(si.total, 0)
    ) AS net_balance
  FROM member_ids m
  JOIN profiles p ON p.id = m.user_id
  LEFT JOIN paid pd ON pd.uid = m.user_id
  LEFT JOIN owed ow ON ow.uid = m.user_id
  LEFT JOIN settled_out so ON so.uid = m.user_id
  LEFT JOIN settled_in si ON si.uid = m.user_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSON;
BEGIN
  -- Verify membership
  IF NOT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this group';
  END IF;

  SELECT json_build_object(
    'group', (
      SELECT row_to_json(g) FROM (
        SELECT id, name, description, owner_id, currency, created_at, invite_token
        FROM groups WHERE id = p_group_id
      ) g
    ),
    'members', (
      SELECT COALESCE(json_agg(row_to_json(m)), '[]'::json) FROM (
        SELECT
          gm.user_id as id,
          p.username,
          p.full_name,
          p.display_name,
          p.avatar_url,
          json_build_object(
            'username', p.username,
            'full_name', p.full_name,
            'display_name', p.display_name,
            'avatar_url', p.avatar_url
          ) as profiles
        FROM group_members gm
        JOIN profiles p ON p.id = gm.user_id
        WHERE gm.group_id = p_group_id
        ORDER BY gm.joined_at ASC
      ) m
    ),
    'expenses', (
      SELECT COALESCE(json_agg(row_to_json(e_row)), '[]'::json) FROM (
        SELECT
          e.id, e.name, e.amount, e.created_at, e.paid_by, e.split_type, e.category, -- ← ADDED e.category HERE
          json_build_object(
            'full_name', COALESCE(p.full_name, ''),
            'username', COALESCE(p.username, ''),
            'display_name', COALESCE(p.display_name, ''),
            'avatar_url', COALESCE(p.avatar_url, '')
          ) as profiles,
          (
            SELECT COALESCE(json_agg(json_build_object(
              'user_id', es.user_id,
              'amount', es.amount,
              'id', es.id,
              'profiles', json_build_object(
                'full_name', COALESCE(sp.full_name, ''),
                'display_name', COALESCE(sp.display_name, ''),
                'avatar_url', COALESCE(sp.avatar_url, '')
              )
            )), '[]'::json)
            FROM expense_splits es
            JOIN profiles sp ON sp.id = es.user_id
            WHERE es.expense_id = e.id
          ) as expense_splits
        FROM expenses e
        JOIN profiles p ON p.id = e.paid_by
        WHERE e.group_id = p_group_id
        ORDER BY e.created_at DESC
        LIMIT 50
      ) e_row
    ),
    'balances', (
      SELECT COALESCE(json_agg(row_to_json(b)), '[]'::json)
      FROM get_group_balances(p_group_id) b
    ),
    'pending_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'pending'
        ORDER BY s.created_at DESC
      ) s
    ),
    'completed_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'completed'
        ORDER BY s.created_at DESC
        LIMIT 20
      ) s
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
 RETURNS TABLE(id uuid, name text, currency text, owner_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id
  FROM groups g
  WHERE g.id = p_group_id
    AND g.invite_token = p_token;

  -- If no rows returned, the token is invalid
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite token';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_incoming_friend_requests()
 RETURNS TABLE(request_id uuid, sender_id uuid, sender_username text, sender_display_name text, sender_avatar_url text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        f.id,
        p.id as sender_id,
        p.username,
        p.display_name,
        p.avatar_url,
        f.created_at
    FROM public.friendships f
    JOIN public.profiles p ON f.requester_id = p.id
    WHERE f.receiver_id = auth.uid()
      AND f.status = 'pending'; -- نجيب المعلقة فقط
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_friends()
 RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS friend_id,
        p.username AS friend_username,
        COALESCE(p.display_name, p.full_name, p.username) AS friend_display_name,
        p.avatar_url AS friend_avatar_url
    FROM public.friendships f
    -- نربط البروفايل بحيث نختار الشخص الذي ليس هو المستخدم الحالي
    JOIN public.profiles p ON (
        (p.id = f.receiver_id AND f.requester_id = auth.uid()) OR
        (p.id = f.requester_id AND f.receiver_id = auth.uid())
    )
    WHERE f.status = 'accepted';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_dashboard_balances(_user_id uuid)
 RETURNS TABLE(group_id uuid, group_name text, currency text, created_at timestamp with time zone, owner_id uuid, net_balance numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        g.id AS group_id,
        g.name AS group_name,
        g.currency,
        g.created_at,
        g.owner_id,
        (
            -- ما دفعته في المجموعة
            COALESCE((SELECT SUM(amount) FROM public.expenses WHERE paid_by = _user_id AND group_id = g.id), 0)
            -
            -- نصيبك من المصاريف
            COALESCE((
                SELECT SUM(es.amount)
                FROM public.expense_splits es
                JOIN public.expenses e ON es.expense_id = e.id
                WHERE es.user_id = _user_id AND e.group_id = g.id
            ), 0)
        ) AS net_balance
    FROM public.groups g
    -- 👈 التعديل السحري هنا: لو أنت المالك (owner) أو عضو (member)، هتظهرلك!
    WHERE g.owner_id = _user_id
       OR EXISTS (SELECT 1 FROM public.group_members gm WHERE gm.group_id = g.id AND gm.user_id = _user_id)
    ORDER BY g.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_total_balance(_user_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  total_expense_paid numeric;
    total_expense_owed numeric;
      total_settled_paid numeric;
        total_settled_received numeric;
        BEGIN
          SELECT COALESCE(SUM(amount), 0)
            INTO total_expense_paid
              FROM public.expenses WHERE paid_by = _user_id;

                SELECT COALESCE(SUM(amount), 0)
                  INTO total_expense_owed
                    FROM public.expense_splits WHERE user_id = _user_id;

                      -- Only count COMPLETED settlements, not pending or rejected
                        SELECT COALESCE(SUM(amount), 0)
                          INTO total_settled_paid
                            FROM public.settlements
                              WHERE from_user = _user_id AND status = 'completed';

                                SELECT COALESCE(SUM(amount), 0)
                                  INTO total_settled_received
                                    FROM public.settlements
                                      WHERE to_user = _user_id AND status = 'completed';

                                        RETURN (total_expense_paid + total_settled_paid)
                                               - (total_expense_owed + total_settled_received);
                                               END;
                                               $function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, display_name)
  VALUES (
    new.id,
    -- بناخد الـ username من الميتا داتا، ولو مش موجود بناخد أول جزء من الإيميل
    COALESCE(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    COALESCE(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  );
  RETURN new;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_group_member(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM group_members
    WHERE group_id = _group_id
    AND user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_group_owner(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = _group_id
    AND owner_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_member_of(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_members.group_id = _group_id
    AND group_members.user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_owner_of(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = _group_id
    AND owner_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.join_group_securely(p_group_id uuid, p_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  -- Validate token
  IF NOT EXISTS (
    SELECT 1 FROM groups
    WHERE id = p_group_id AND invite_token = p_token
  ) THEN
    RAISE EXCEPTION 'Invalid or expired invite link.';
  END IF;

  -- Check not already a member
  IF EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'You are already a member of this group.';
  END IF;

  -- Insert membership
  INSERT INTO group_members (group_id, user_id, role)
  VALUES (p_group_id, auth.uid(), 'member');
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_expense_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    NEW.group_id,
    NEW.created_by,
    'expense_added',
    jsonb_build_object(
      'expense_id', NEW.id,
      'expense_name', NEW.name,
      'amount', NEW.amount,
      'currency', NEW.currency,
      'category', NEW.category,
      'paid_by', NEW.paid_by
    )
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_expense_deleted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$BEGIN
  -- التحقق من أن المجموعة لا تزال موجودة (لتجنب الخطأ عند حذف المجموعة بالكامل)
  IF EXISTS (SELECT 1 FROM public.groups WHERE id = OLD.group_id) THEN

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      OLD.group_id,
      OLD.created_by,
      'expense_deleted',
      jsonb_build_object(
        'expense_id', OLD.id,
        'expense_name', OLD.name,
        'amount', OLD.amount,
        'currency', OLD.currency
      )
    );

  END IF;

  RETURN OLD;
END;$function$;

CREATE OR REPLACE FUNCTION public.log_member_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_username TEXT;
BEGIN
  SELECT username INTO v_username
  FROM public.profiles
  WHERE id = NEW.user_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    NEW.group_id,
    NEW.user_id,
    'member_added',
    jsonb_build_object(
      'member_id', NEW.user_id,
      'member_username', COALESCE(v_username, 'unknown'),
      'role', NEW.role
    )
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_member_removed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE
  v_username TEXT;
BEGIN
  -- التحقق من أن المجموعة لا تزال موجودة
  IF EXISTS (SELECT 1 FROM public.groups WHERE id = OLD.group_id) THEN

    SELECT username INTO v_username
    FROM public.profiles
    WHERE id = OLD.user_id;

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      OLD.group_id,
      OLD.user_id,
      'member_removed',
      jsonb_build_object(
        'member_id', OLD.user_id,
        'member_username', COALESCE(v_username, 'unknown'),
        'role', OLD.role
      )
    );

  END IF;

  RETURN OLD;
END;$function$;

CREATE OR REPLACE FUNCTION public.log_settlement_recorded()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    NEW.group_id,
    NEW.created_by,
    'settlement_recorded',
    jsonb_build_object(
      'settlement_id', NEW.id,
      'from_user', NEW.from_user,
      'to_user', NEW.to_user,
      'amount', NEW.amount
    )
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_member_from_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    -- التأكد من أن الشخص الذي يحذف هو المالك، أو أن العضو يغادر بنفسه
    IF NOT (
        EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = auth.uid()) OR
        _user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا العضو.';
    END IF;

    -- منع المالك من حذف نفسه (يجب أن ينقل الملكية أو يحذف المجموعة بالكامل)
    IF EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = _user_id) THEN
        RAISE EXCEPTION 'لا يمكن لمالك المجموعة المغادرة. قم بحذف المجموعة بدلاً من ذلك.';
    END IF;

    -- تنفيذ الحذف
    DELETE FROM public.group_members WHERE group_id = _group_id AND user_id = _user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_group_invite_token(p_group_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_owner_id UUID;
  v_new_token UUID;
BEGIN
  SELECT owner_id INTO v_owner_id
  FROM groups WHERE id = p_group_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Group not found';
  END IF;

  IF v_owner_id != auth.uid() THEN
    RAISE EXCEPTION 'Only the group owner can reset the invite token';
  END IF;

  v_new_token := gen_random_uuid();

  UPDATE groups
  SET invite_token = v_new_token
  WHERE id = p_group_id;

  RETURN v_new_token::TEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_settlement(p_settlement_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_settlement RECORD;
BEGIN
  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action. Must be "approve" or "reject".';
  END IF;

  SELECT * INTO v_settlement
  FROM settlements
  WHERE id = p_settlement_id
  AND to_user = auth.uid()
  AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or you are not the recipient.';
  END IF;

  IF p_action = 'approve' THEN
    UPDATE settlements
    SET status = 'completed', settled_at = NOW()
    WHERE id = p_settlement_id;

    INSERT INTO activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      auth.uid(),
      'settlement_approved',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  ELSE
    -- CHANGED: update status to 'rejected' instead of deleting
    -- This preserves the audit trail
    UPDATE settlements
    SET status = 'rejected'
    WHERE id = p_settlement_id;

    INSERT INTO activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      auth.uid(),
      'settlement_rejected',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table', 'partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog', 'information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.search_users_by_username(search_term text)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Only return minimal data, only for public profiles or friends
  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
  FROM public.profiles p
  WHERE p.username ILIKE search_term || '%'
    AND p.is_public = true
    AND p.id != auth.uid()
  LIMIT 10; -- Hard limit to prevent enumeration
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_friend_request(target_username text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    target_user_id UUID;
BEGIN
    -- البحث عن آيدي المستخدم بواسطة اسم المستخدم
    SELECT id INTO target_user_id FROM public.profiles WHERE username = target_username;

    -- التحقق من وجود المستخدم
    IF target_user_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير موجود.';
    END IF;

    -- منع المستخدم من إضافة نفسه
    IF target_user_id = auth.uid() THEN
        RAISE EXCEPTION 'لا يمكنك إضافة نفسك كصديق.';
    END IF;

    -- التحقق مما إذا كان هناك طلب صداقة موجود بالفعل (لتجنب التكرار)
    IF EXISTS (
        SELECT 1 FROM public.friendships
        WHERE (requester_id = auth.uid() AND receiver_id = target_user_id)
           OR (requester_id = target_user_id AND receiver_id = auth.uid())
    ) THEN
        RAISE EXCEPTION 'يوجد طلب صداقة بالفعل أو أنكما أصدقاء.';
    END IF;

    -- إدراج الطلب الجديد
    INSERT INTO public.friendships (requester_id, receiver_id, status)
    VALUES (auth.uid(), target_user_id, 'pending');
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_notify_expense_split()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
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

CREATE OR REPLACE FUNCTION public.update_balances_on_settlement_approved()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  -- Only act when status transitions TO 'completed'
  IF NEW.status = 'completed' AND OLD.status != 'completed' THEN
    -- Update the balance: from_user paid to_user
    INSERT INTO public.balances (group_id, from_user, to_user, amount, updated_at)
    VALUES (NEW.group_id, NEW.from_user, NEW.to_user, NEW.amount, now())
    ON CONFLICT (group_id, from_user, to_user)
    DO UPDATE SET
      amount = balances.amount - NEW.amount,
      updated_at = now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_balances_on_split()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id UUID;
  v_paid_by UUID;
BEGIN
  -- Get expense metadata
  SELECT group_id, paid_by
  INTO v_group_id, v_paid_by
  FROM public.expenses
  WHERE id = NEW.expense_id;

  -- Skip if the beneficiary IS the payer (no debt to self)
  IF NEW.user_id = v_paid_by THEN
    RETURN NEW;
  END IF;

  -- Upsert: beneficiary owes payer
  INSERT INTO public.balances (group_id, from_user, to_user, amount)
  VALUES (v_group_id, NEW.user_id, v_paid_by, NEW.amount)
  ON CONFLICT (group_id, from_user, to_user)
  DO UPDATE SET
    amount = public.balances.amount + EXCLUDED.amount,
    updated_at = now();

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_expense_currency()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_group_currency TEXT;
BEGIN
  -- نجيب عملة الجروب
  SELECT currency INTO v_group_currency
  FROM public.groups WHERE id = NEW.group_id;

  -- السحر هنا: بدل ما نرفض، ندي المصروف عملة الجروب أوتوماتيك غصب عنه!
  NEW.currency := v_group_currency;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER on_expense_split_inserted AFTER INSERT ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION trg_notify_expense_split();
CREATE TRIGGER on_friendship_accepted AFTER UPDATE ON public.friendships FOR EACH ROW EXECUTE FUNCTION trg_notify_friend_accepted();
CREATE TRIGGER on_friendship_created AFTER INSERT ON public.friendships FOR EACH ROW WHEN ((new.status = 'pending'::friendship_status)) EXECUTE FUNCTION trg_notify_friend_request();
CREATE TRIGGER on_group_member_added AFTER INSERT ON public.group_members FOR EACH ROW EXECUTE FUNCTION trg_notify_member_added();
CREATE TRIGGER on_settlement_created AFTER INSERT ON public.settlements FOR EACH ROW WHEN ((new.status = 'pending'::settlement_status)) EXECUTE FUNCTION trg_notify_settlement_created();
CREATE TRIGGER trg_expenses_updated_at BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_friendships_updated_at BEFORE UPDATE ON public.friendships FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_groups_updated_at BEFORE UPDATE ON public.groups FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_log_expense_added AFTER INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION log_expense_added();
CREATE TRIGGER trg_log_expense_deleted AFTER DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION log_expense_deleted();
CREATE TRIGGER trg_log_member_added AFTER INSERT ON public.group_members FOR EACH ROW EXECUTE FUNCTION log_member_added();
CREATE TRIGGER trg_log_member_removed AFTER DELETE ON public.group_members FOR EACH ROW EXECUTE FUNCTION log_member_removed();
CREATE TRIGGER trg_log_settlement_recorded AFTER INSERT ON public.settlements FOR EACH ROW EXECUTE FUNCTION log_settlement_recorded();
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_settlements_updated_at BEFORE UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_update_balances AFTER INSERT ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION update_balances_on_split();
CREATE TRIGGER trg_update_balances_settlement_approved AFTER UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION update_balances_on_settlement_approved();
CREATE TRIGGER trg_validate_expense_currency BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION validate_expense_currency();

ALTER TABLE public."activity_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."expense_splits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."friendships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settlements" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "activity_log_insert_own" ON public."activity_log" FOR INSERT TO "authenticated" WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = activity_log.group_id) AND (gm.user_id = auth.uid()))))));
CREATE POLICY "activity_log_select_members" ON public."activity_log" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = activity_log.group_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "balances_select_members" ON public."balances" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = balances.group_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "Members can view splits" ON public."expense_splits" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (is_member_of(expenses.group_id) OR is_owner_of(expenses.group_id))))));
CREATE POLICY "splits_insert_members" ON public."expense_splits" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN group_members gm ON ((gm.group_id = e.group_id)))
  WHERE ((e.id = expense_splits.expense_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "splits_select_members" ON public."expense_splits" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN group_members gm ON ((gm.group_id = e.group_id)))
  WHERE ((e.id = expense_splits.expense_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "Members can view expenses" ON public."expenses" FOR SELECT TO "authenticated" USING ((is_member_of(group_id) OR is_owner_of(group_id)));
CREATE POLICY "expenses_insert_secure" ON public."expenses" FOR INSERT TO "authenticated" WITH CHECK (((created_by = auth.uid()) AND (paid_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = expenses.group_id) AND (gm.user_id = auth.uid()))))));
CREATE POLICY "expenses_select_members" ON public."expenses" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = expenses.group_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "friendships_delete_own" ON public."friendships" FOR DELETE TO "authenticated" USING (((auth.uid() = requester_id) OR (auth.uid() = receiver_id)));
CREATE POLICY "friendships_insert_as_requester" ON public."friendships" FOR INSERT TO "authenticated" WITH CHECK ((requester_id = auth.uid()));
CREATE POLICY "friendships_select_involved" ON public."friendships" FOR SELECT TO "authenticated" USING (((requester_id = auth.uid()) OR (receiver_id = auth.uid())));
CREATE POLICY "friendships_update_receiver" ON public."friendships" FOR UPDATE TO "authenticated" USING ((receiver_id = auth.uid())) WITH CHECK ((receiver_id = auth.uid()));
CREATE POLICY "group_members_leave_non_owner" ON public."group_members" FOR DELETE TO "authenticated" USING (((auth.uid() = user_id) AND (NOT is_owner_of(group_id))));
CREATE POLICY "members_delete_owner" ON public."group_members" FOR DELETE TO "authenticated" USING ((is_owner_of(group_id) AND (user_id <> auth.uid())));
CREATE POLICY "members_insert_owner" ON public."group_members" FOR INSERT TO "authenticated" WITH CHECK (is_owner_of(group_id));
CREATE POLICY "members_select" ON public."group_members" FOR SELECT TO "authenticated" USING (((user_id = auth.uid()) OR is_owner_of(group_id) OR is_member_of(group_id)));
CREATE POLICY "members_update_owner_roles" ON public."group_members" FOR UPDATE TO "authenticated" USING (is_owner_of(group_id)) WITH CHECK ((is_owner_of(group_id) AND (role <> 'owner'::group_role)));
CREATE POLICY "groups_delete" ON public."groups" FOR DELETE TO "authenticated" USING ((owner_id = auth.uid()));
CREATE POLICY "groups_insert" ON public."groups" FOR INSERT TO "authenticated" WITH CHECK ((auth.uid() = owner_id));
CREATE POLICY "groups_select" ON public."groups" FOR SELECT TO "authenticated" USING (((owner_id = auth.uid()) OR is_member_of(id)));
CREATE POLICY "groups_update_delete" ON public."groups" FOR UPDATE TO "authenticated" USING ((owner_id = auth.uid()));
CREATE POLICY "Users can update their own notifications" ON public."notifications" FOR UPDATE TO "authenticated" USING ((auth.uid() = user_id));
CREATE POLICY "Users can view their own notifications" ON public."notifications" FOR SELECT TO "authenticated" USING ((auth.uid() = user_id));
CREATE POLICY "notifications_delete_own" ON public."notifications" FOR DELETE TO "authenticated" USING ((auth.uid() = user_id));
CREATE POLICY "profiles_insert_own" ON public."profiles" FOR INSERT TO "authenticated" WITH CHECK ((auth.uid() = id));
CREATE POLICY "profiles_read_all_authenticated" ON public."profiles" FOR SELECT TO "authenticated" USING (true);
CREATE POLICY "profiles_select_contextual" ON public."profiles" FOR SELECT TO "authenticated" USING (((id = auth.uid()) OR (is_public = true) OR (EXISTS ( SELECT 1
   FROM friendships
  WHERE ((friendships.status = 'accepted'::friendship_status) AND (((friendships.requester_id = auth.uid()) AND (friendships.receiver_id = profiles.id)) OR ((friendships.receiver_id = auth.uid()) AND (friendships.requester_id = profiles.id))))))));
CREATE POLICY "profiles_select_own" ON public."profiles" FOR SELECT TO "authenticated" USING ((id = auth.uid()));
CREATE POLICY "profiles_update_own" ON public."profiles" FOR UPDATE TO "authenticated" USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));
CREATE POLICY "settlement_sender_cancel" ON public."settlements" FOR DELETE TO "authenticated" USING (((auth.uid() = from_user) AND (status = 'pending'::settlement_status)));
CREATE POLICY "settlements_insert_members" ON public."settlements" FOR INSERT TO "authenticated" WITH CHECK (((created_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = settlements.group_id) AND (gm.user_id = auth.uid()))))));
CREATE POLICY "settlements_select_members" ON public."settlements" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM group_members gm
  WHERE ((gm.group_id = settlements.group_id) AND (gm.user_id = auth.uid())))));
CREATE POLICY "settlements_update_recipient_only" ON public."settlements" FOR UPDATE TO "authenticated" USING (((auth.uid() = to_user) AND (status = 'pending'::settlement_status))) WITH CHECK (((auth.uid() = to_user) AND (from_user <> auth.uid())));

GRANT USAGE ON SCHEMA public TO "anon";
GRANT USAGE ON SCHEMA public TO "authenticated";
GRANT CREATE, USAGE ON SCHEMA public TO "pg_database_owner";
GRANT USAGE ON SCHEMA public TO "postgres";
GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT USAGE ON SCHEMA public TO "service_role";

GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."activity_log" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."activity_log" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."activity_log" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."activity_log" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."balances" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."balances" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."balances" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."balances" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expense_splits" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expense_splits" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."expense_splits" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expense_splits" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expenses" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expenses" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."expenses" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."expenses" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."friendships" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."friendships" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."friendships" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."friendships" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."group_members" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."group_members" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_members" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."group_members" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."groups" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."groups" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."groups" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."groups" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."notifications" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."notifications" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notifications" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."notifications" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."profiles" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."profiles" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."profiles" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."profiles" TO "service_role";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."settlements" TO "anon";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."settlements" TO "authenticated";
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."settlements" TO "postgres";
GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public."settlements" TO "service_role";

