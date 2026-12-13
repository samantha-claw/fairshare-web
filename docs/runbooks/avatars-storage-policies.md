# Runbook: the `avatars` storage bucket and its three policies

**What this is.** The `avatars` bucket and its row-level security live in Supabase's own `storage` schema, which the migration role does not own, so they cannot ship as a migration. This file is the checklist that makes the step reproducible: run it once per environment, and re-read it at launch so it is not forgotten.

**Where it applies.** The Dev Copy project (`clrkvpzkfjpkphscdidy`) first, applied by the agent account (Administrator on the Dev Copy org). Production needs the same three policies before launch, applied by whoever holds that project, under the same checklist.

**Prerequisite, do not skip.** The app must already be the version where an avatar *replacement* performs no `remove` call (PR #231, merged 2026-12-13). Before that, replacement uploads and cleanup share one storage path, so a cleanup could delete the image just uploaded; the only reason that was harmless is that the DELETE was refused for lack of a policy. Applying these policies to an older app version makes that bug live.

## 1. The bucket

`avatars`, **public**. Public read is what `getPublicUrl()` relies on, so there is deliberately no SELECT policy below - reads go through the public URL and are not policy-gated.

On Dev the bucket already exists. On a fresh project create it first:

```sql
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;
```

## 2. The three policies

Each one is scoped to the bucket, granted to `authenticated` only, and constrained to the caller's own folder. The predicate is written with the `auth.uid()` call wrapped in a sub-select - `(select auth.uid()::text)` - because that is the form the RLS planner can hoist out of the row loop; a bare call is evaluated per row.

```sql
-- 1. Upload: a signed-in user may write only inside their own folder.
create policy "avatars_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

-- 2. Replace: the upload uses upsert, so a second upload is an UPDATE of the same object.
create policy "avatars_update_own_folder" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

-- 3. Remove: a user's own client can delete their own picture. Required for account deletion (#226).
create policy "avatars_delete_own_folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
```

No wildcard, no `LIKE`, no pattern that could reach another folder. If a policy has to differ from the text above, stop and record why before applying it - a silently adapted predicate is how a bucket becomes shared.

## 3. Verification

Three checks. The third is the one that proves the policies are scoped rather than merely present.

```sql
-- a) The three policies exist on the right table, with the right command and role.
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
```

b) As a signed-in user, upload a file to `<their uid>/profile_image`, upload it again (the upsert needs policy 2), then remove it from the client with `supabase.storage.from('avatars').remove(['<uid>/profile_image'])`. It must succeed and the public URL must stop resolving.

c) **Negative check.** As the same user, try to remove another user's object, `<other-uid>/profile_image`. It must fail or remove nothing. If it succeeds, the predicate is wrong: stop, drop the policies, and re-apply from the text above.

## 4. Rollback

```sql
drop policy if exists "avatars_insert_own_folder" on storage.objects;
drop policy if exists "avatars_update_own_folder" on storage.objects;
drop policy if exists "avatars_delete_own_folder" on storage.objects;
```

Dropping the policies does not touch the bucket or any stored file; it returns the environment to the state where writes and deletes are refused. The bucket is left alone deliberately - dropping it would delete every stored avatar.

## 5. Record

Once the step has actually been executed in an environment, record it in the coordination issue with the environment, the date, and the result of the three checks - including the negative one. Not before.
