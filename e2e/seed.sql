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

-- #670: one expense, so the PDF under test renders a real row instead of an empty report. Written
-- here rather than clicked into existence in the browser: the browser test's subject is the export,
-- and a report about a group with no expenses would not exercise the renderer's row path.
-- One transaction: the split-sum invariant is a deferred constraint trigger, so the expense and its
-- splits have to reach commit together or the expense alone fails the sum check.
begin;
insert into public."expenses" (id, group_id, name, amount, currency, paid_by, split_type, category, expense_date, created_by, created_at) values
  ('55555555-5555-4555-8555-555555555551', '22222222-2222-4222-8222-222222222222', 'Weekly groceries', 1234.00, 'EGP', :'uid'::uuid, 'equal', 'food', current_date - 3, :'uid'::uuid, now() - interval '3 days')
on conflict (id) do nothing;

-- percentage stays NULL on an 'equal' split: 20261212200000_split_weights_and_exact_sums refuses a
-- percentage on any split whose parent is not a percentage split.
insert into public."expense_splits" (id, expense_id, user_id, amount) values
  ('66666666-6666-4666-8666-666666666661', '55555555-5555-4555-8555-555555555551', :'uid'::uuid, 1234.00)
on conflict (id) do nothing;
commit;
