-- E2E seed for #662. Local stack only, after `supabase start` and `db reset`.
-- The password is generated inside the CI job and passed as SEED_PASSWORD; \getenv keeps it off every
-- command line, and nothing here writes it to a file.
\getenv uid E2E_USER_ID
\getenv peer_uid E2E_PEER_ID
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

-- #660: a name that starts with a neutral character. In an RTL line `[` resolves to the paragraph's
-- direction, so this row reads "UI audit 2026-12-12 [AUDIT]" unless the run is isolated - which is the
-- defect the E2E spec measures, on the dashboard card, the activity feed and the profile page.
insert into public."groups" (id, name, owner_id, currency) values
  ('22222222-2222-4222-8222-222222222223', '[AUDIT] UI audit 2026-12-12', :'uid'::uuid, 'EGP')
on conflict (id) do nothing;

insert into public."group_members" (group_id, user_id, role) values
  ('22222222-2222-4222-8222-222222222223', :'uid'::uuid, 'owner')
on conflict do nothing;

-- #719: nothing here inserts into `settlements`, and that is now a pinned expectation rather than an
-- accident. `e2e/group-tabs-overflow.spec.ts` asserts that no group tab carries a settle badge, because the
-- badge pill (`min-w-[20px] px-1.5` on the trigger, `components/ui/tabs.tsx:48`) widens that tab by 20-28px
-- and can wrap the six-label strip to three rows with no layout change. Adding a settlement to this seed
-- will turn that case red on purpose: update the case's row expectation with it.
insert into public."activity_log" (id, group_id, user_id, action, metadata, created_at) values
  ('33333333-3333-4333-8333-333333333341', '22222222-2222-4222-8222-222222222223', :'uid'::uuid,
   'expense_added', '{"expense_name":"[AUDIT] Dinner","amount":1234,"currency":"EGP"}'::jsonb, now() - interval '1 hours')
on conflict (id) do nothing;

-- #193: the peer the stranger view is measured against. A username nothing else asserts on, no group and
-- no activity, so every existing single-user assumption in the suite is untouched.
insert into public."profiles" (id, username, display_name)
values (:'peer_uid'::uuid, 'e2epeer', 'E2E Peer')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;
