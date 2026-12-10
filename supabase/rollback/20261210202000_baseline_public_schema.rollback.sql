-- Rollback for the baseline schema migration.
--
-- DESTRUCTIVE: this drops every table the baseline creates, and with it all row data
-- in the public schema. It exists so the baseline can be undone on a database that the
-- baseline itself created (a fresh CI or staging instance). Never run it against a
-- database that holds real data.
--
-- Not undone: the extensions, and anything in the platform-managed schemas.

-- Functions and RPCs first, then tables, then types.
DROP FUNCTION IF EXISTS accept_friend_request(uuid) CASCADE;
DROP FUNCTION IF EXISTS add_creator_to_group_members() CASCADE;
DROP FUNCTION IF EXISTS add_expense_custom_split(uuid,text,numeric,jsonb,text,uuid,text) CASCADE;
DROP FUNCTION IF EXISTS add_member_to_group(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS add_owner_to_group() CASCADE;
DROP FUNCTION IF EXISTS check_username_available(text) CASCADE;
DROP FUNCTION IF EXISTS create_new_group(text) CASCADE;
DROP FUNCTION IF EXISTS decline_friend_request(uuid) CASCADE;
DROP FUNCTION IF EXISTS delete_expense(uuid) CASCADE;
DROP FUNCTION IF EXISTS delete_my_account() CASCADE;
DROP FUNCTION IF EXISTS edit_expense_custom_split(uuid,text,numeric,uuid,jsonb,text,text) CASCADE;
DROP FUNCTION IF EXISTS get_dashboard_data() CASCADE;
DROP FUNCTION IF EXISTS get_friends_to_invite(uuid) CASCADE;
DROP FUNCTION IF EXISTS get_group_balances(uuid) CASCADE;
DROP FUNCTION IF EXISTS get_group_details(uuid) CASCADE;
DROP FUNCTION IF EXISTS get_group_preview_with_token(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS get_incoming_friend_requests() CASCADE;
DROP FUNCTION IF EXISTS get_my_friends() CASCADE;
DROP FUNCTION IF EXISTS get_user_dashboard_balances(uuid) CASCADE;
DROP FUNCTION IF EXISTS get_user_total_balance(uuid) CASCADE;
DROP FUNCTION IF EXISTS handle_new_user() CASCADE;
DROP FUNCTION IF EXISTS is_group_member(uuid) CASCADE;
DROP FUNCTION IF EXISTS is_group_owner(uuid) CASCADE;
DROP FUNCTION IF EXISTS is_member_of(uuid) CASCADE;
DROP FUNCTION IF EXISTS is_owner_of(uuid) CASCADE;
DROP FUNCTION IF EXISTS join_group_securely(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS log_expense_added() CASCADE;
DROP FUNCTION IF EXISTS log_expense_deleted() CASCADE;
DROP FUNCTION IF EXISTS log_member_added() CASCADE;
DROP FUNCTION IF EXISTS log_member_removed() CASCADE;
DROP FUNCTION IF EXISTS log_settlement_recorded() CASCADE;
DROP FUNCTION IF EXISTS remove_member_from_group(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS reset_group_invite_token(uuid) CASCADE;
DROP FUNCTION IF EXISTS respond_to_settlement(uuid,text) CASCADE;
DROP FUNCTION IF EXISTS rls_auto_enable() CASCADE;
DROP FUNCTION IF EXISTS search_users_by_username(text) CASCADE;
DROP FUNCTION IF EXISTS send_friend_request(text) CASCADE;
DROP FUNCTION IF EXISTS set_updated_at() CASCADE;
DROP FUNCTION IF EXISTS trg_notify_expense_split() CASCADE;
DROP FUNCTION IF EXISTS trg_notify_friend_accepted() CASCADE;
DROP FUNCTION IF EXISTS trg_notify_friend_request() CASCADE;
DROP FUNCTION IF EXISTS trg_notify_member_added() CASCADE;
DROP FUNCTION IF EXISTS trg_notify_settlement_created() CASCADE;
DROP FUNCTION IF EXISTS update_balances_on_settlement_approved() CASCADE;
DROP FUNCTION IF EXISTS update_balances_on_split() CASCADE;
DROP FUNCTION IF EXISTS validate_expense_currency() CASCADE;

DROP TABLE IF EXISTS public."activity_log" CASCADE;
DROP TABLE IF EXISTS public."balances" CASCADE;
DROP TABLE IF EXISTS public."expense_splits" CASCADE;
DROP TABLE IF EXISTS public."expenses" CASCADE;
DROP TABLE IF EXISTS public."friendships" CASCADE;
DROP TABLE IF EXISTS public."group_members" CASCADE;
DROP TABLE IF EXISTS public."groups" CASCADE;
DROP TABLE IF EXISTS public."notifications" CASCADE;
DROP TABLE IF EXISTS public."profiles" CASCADE;
DROP TABLE IF EXISTS public."settlements" CASCADE;

DROP TYPE IF EXISTS public."activity_action";
DROP TYPE IF EXISTS public."expense_category";
DROP TYPE IF EXISTS public."friendship_status";
DROP TYPE IF EXISTS public."group_role";
DROP TYPE IF EXISTS public."settlement_status";
DROP TYPE IF EXISTS public."split_type";
