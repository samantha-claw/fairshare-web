-- E2E seed for #662. Local stack only, after `supabase start` and `db reset`.
-- The password is generated inside the CI job and passed as SEED_PASSWORD; \getenv keeps it off every
-- command line, and nothing here writes it to a file.
\getenv uid E2E_USER_ID
set search_path = public, extensions;

insert into public."groups" (id, name, owner_id, currency) values
  ('22222222-2222-4222-8222-222222222222', 'Flat 3 · Maadi', :'uid'::uuid, 'EGP')
on conflict (id) do nothing;

insert into public."group_members" (group_id, user_id, role) values
  ('22222222-2222-4222-8222-222222222222', :'uid'::uuid, 'owner')
on conflict do nothing;

insert into public."activity_log" (id, group_id, user_id, action, metadata, created_at) values
  ('33333333-3333-4333-8333-333333333331', '22222222-2222-4222-8222-222222222222', :'uid'::uuid,
   'settlement_approved', '{"amount":5000,"currency":"USD","settlement_id":"44444444-4444-4444-8444-444444444444","to_user":"11111111-1111-4111-8111-111111111111"}'::jsonb, now() - interval '2 hours'),
  ('33333333-3333-4333-8333-333333333332', '22222222-2222-4222-8222-222222222222', :'uid'::uuid,
   'expense_added', '{"expense_name":"Reimbursementforantidisestablishmentarianism","amount":123400,"currency":"JPY"}'::jsonb, now() - interval '5 hours'),
  ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', :'uid'::uuid,
   'ownership_transferred', '{}'::jsonb, now() - interval '26 hours')
on conflict (id) do nothing;

-- #666's two hard cases, for the seeded stack: a settlement whose two steps must collapse into one
-- row carrying the latest step and its time, and a group with more activity rows than one page.
insert into public."groups" (id, name, owner_id, currency) values
  ('22222222-2222-4222-8222-22222222222a', 'Settlement group', :'uid'::uuid, 'USD'),
  ('22222222-2222-4222-8222-22222222222b', 'Many rows group', :'uid'::uuid, 'USD')
on conflict (id) do nothing;

insert into public."group_members" (group_id, user_id, role) values
  ('22222222-2222-4222-8222-22222222222a', :'uid'::uuid, 'owner'),
  ('22222222-2222-4222-8222-22222222222b', :'uid'::uuid, 'owner')
on conflict do nothing;

insert into public."activity_log" (id, group_id, user_id, action, metadata, created_at) values
  ('55555555-5555-4555-8555-555555555551', '22222222-2222-4222-8222-22222222222a', :'uid'::uuid,
   'settlement_recorded', '{"amount":40,"currency":"USD","settlement_id":"66666666-6666-4666-8666-666666666666"}'::jsonb, now() - interval '3 hours'),
  ('55555555-5555-4555-8555-555555555552', '22222222-2222-4222-8222-22222222222a', :'uid'::uuid,
   'settlement_initiated', '{"amount":40,"currency":"USD","settlement_id":"66666666-6666-4666-8666-666666666666"}'::jsonb, now() - interval '2 hours')
on conflict (id) do nothing;

insert into public."activity_log" (id, group_id, user_id, action, metadata, created_at)
select
  ('77777777-7777-4777-8777-7777777777' || lpad(n::text, 2, '0'))::uuid,
  '22222222-2222-4222-8222-22222222222b', :'uid'::uuid, 'expense_added',
  jsonb_build_object('expense_name', 'Paging row ' || lpad(n::text, 2, '0'), 'amount', n, 'currency', 'USD'),
  now() - interval '1 day' - (n || ' minutes')::interval
from generate_series(1, 25) as n
on conflict (id) do nothing;
