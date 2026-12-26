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
   'expense_added', '{"expense_name":"Reimbursementforantidisestablishmentarianism","amount":123400,"currency":"JPY"}'::jsonb,
   -- The today row, and it is the EXPENSE rather than the settlement on purpose. Between midnight and
   -- 02:00 `now() - 2 hours` lands on yesterday, so the feed drew one day header and
   -- `e2e/activity.spec.ts` failed - #532's run at 01:59:50 was red, #677's at 02:03 was green.
   -- Clamping the settlement row instead would put it under an hour old and break the spec's
   -- `approved · \d+h ago` assertion, which is a real assertion about the row's time. This row's age
   -- is not asserted, so it can carry the clamp: midnight today, or five hours back once that is
   -- later. Never in the future, and always on today.
   --
   -- The clamp is computed in the DB session's zone and the feed groups days in the browser's zone.
   -- CI runs both in UTC, which is where this is gated. A browser zone behind the database's would put
   -- the clamped row back on yesterday, so a local E2E run can still hit the original bug.
   greatest(date_trunc('day', now()), now() - interval '5 hours')),
  ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', :'uid'::uuid,
   'ownership_transferred', '{}'::jsonb, now() - interval '26 hours')
on conflict (id) do nothing;
