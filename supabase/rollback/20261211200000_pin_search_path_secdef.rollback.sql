-- [DB] rollback for 20261211200000_pin_search_path_secdef.sql
--
-- Puts every function back to the exact state it was in before: the eleven that had no search_path
-- get it removed again, and the nineteen that pinned 'public' alone go back to that. The eight on
-- '' and the one on pg_catalog were never touched by the migration and are not listed here.
--
-- While this is applied, #18 and #89 are open again: a temporary table named groups, expenses,
-- notifications or profiles can be resolved ahead of the real one inside these functions, which run
-- as their owner.

-- The eleven that had no pin at all.
ALTER FUNCTION add_creator_to_group_members() RESET search_path;
ALTER FUNCTION create_new_group(text) RESET search_path;
ALTER FUNCTION get_incoming_friend_requests() RESET search_path;
ALTER FUNCTION join_group_securely(uuid,uuid) RESET search_path;
ALTER FUNCTION reset_group_invite_token(uuid) RESET search_path;
ALTER FUNCTION trg_notify_expense_split() RESET search_path;
ALTER FUNCTION trg_notify_friend_accepted() RESET search_path;
ALTER FUNCTION trg_notify_friend_request() RESET search_path;
ALTER FUNCTION trg_notify_member_added() RESET search_path;
ALTER FUNCTION trg_notify_settlement_created() RESET search_path;
ALTER FUNCTION update_balances_on_settlement_approved() RESET search_path;

-- The nineteen that pinned 'public' alone.
ALTER FUNCTION accept_friend_request(uuid) SET search_path TO 'public';
ALTER FUNCTION add_expense_custom_split(uuid,text,numeric,jsonb,text,uuid,text) SET search_path TO 'public';
ALTER FUNCTION add_member_to_group(uuid,uuid) SET search_path TO 'public';
ALTER FUNCTION check_username_available(text) SET search_path TO 'public';
ALTER FUNCTION decline_friend_request(uuid) SET search_path TO 'public';
ALTER FUNCTION delete_expense(uuid) SET search_path TO 'public';
ALTER FUNCTION delete_my_account() SET search_path TO 'public';
ALTER FUNCTION edit_expense_custom_split(uuid,text,numeric,uuid,jsonb,text,text) SET search_path TO 'public';
ALTER FUNCTION get_friends_to_invite(uuid) SET search_path TO 'public';
ALTER FUNCTION get_group_preview_with_token(uuid,uuid) SET search_path TO 'public';
ALTER FUNCTION get_my_friends() SET search_path TO 'public';
ALTER FUNCTION handle_new_user() SET search_path TO 'public';
ALTER FUNCTION is_group_member(uuid) SET search_path TO 'public';
ALTER FUNCTION is_group_owner(uuid) SET search_path TO 'public';
ALTER FUNCTION is_member_of(uuid) SET search_path TO 'public';
ALTER FUNCTION is_owner_of(uuid) SET search_path TO 'public';
ALTER FUNCTION remove_member_from_group(uuid,uuid) SET search_path TO 'public';
ALTER FUNCTION search_users_by_username(text) SET search_path TO 'public';
ALTER FUNCTION send_friend_request(text) SET search_path TO 'public';
