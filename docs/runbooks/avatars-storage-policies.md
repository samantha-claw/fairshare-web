# Runbook: the `avatars` storage bucket and its three policies

**What this is.** The `avatars` bucket and its row-level security live in Supabase's own `storage` schema, which the migration role does not own, so they cannot ship as a migration. This file is the checklist that makes the step reproducible: run it once per environment, and re-read it at launch so it is not forgotten.

**Where it applies.** The Dev Copy project (`clrkvpzkfjpkphscdidy`) first, applied by the agent account (Administrator on the Dev Copy org). Production needs the same three policies before launch, applied by whoever holds that project, under the same checklist.

**Prerequisites, do not skip. Both, and in this order of reasoning.** This checklist is written to be followed only on a deployment that already carries both fixes:

- **#231, merged 2026-12-13.** An avatar *replacement* performs no `remove` call. Before it, replacement uploads and cleanup share one storage path, so a cleanup can delete the image just uploaded.
- **#237, merged.** Avatar *removal* updates the profile before it deletes the object. Before it, the object is deleted first, so a failed profile update leaves the profile pointing at bytes that are gone - in a public bucket, with nothing left to render.

Both orderings are harmless today for one reason only: the DELETE is refused for lack of a policy. **Policy 3 below is what ends that protection**, which is why policy 3 stays unapplied until both fixes are live. Policies 1 and 2 are unaffected by either ordering: they only ever allow writes inside the caller's own folder, and an upsert that replaces a picture is what the app already does.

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

Each statement is prefixed with `drop policy if exists` so the block is idempotent: if a partial apply leaves the first policy created and the second failed, re-running this section is the retry, and the rollback in section 4 stays the rollback.

```sql
-- 1. Upload: a signed-in user may write only inside their own folder.
drop policy if exists "avatars_insert_own_folder" on storage.objects;
create policy "avatars_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

-- 2. Replace: the upload uses upsert, so a second upload is an UPDATE of the same object.
drop policy if exists "avatars_update_own_folder" on storage.objects;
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
drop policy if exists "avatars_delete_own_folder" on storage.objects;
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

c) **Negative check.** As the same user, try to remove another user's object, `<other-uid>/profile_image`. **Expect zero rows removed, not an error.** Under row-level security a delete that matches no permitted row returns success with an empty result, so a response that looks like a success is the correct outcome here, and the only thing that matters is that the object still exists. Check it: re-read the object (or its public URL) and confirm the bytes are still there. If the object is gone, the predicate is wrong: stop, drop the policies, and re-apply from the text above.

## 4. Rollback

```sql
drop policy if exists "avatars_insert_own_folder" on storage.objects;
drop policy if exists "avatars_update_own_folder" on storage.objects;
drop policy if exists "avatars_delete_own_folder" on storage.objects;
```

Dropping the policies does not touch the bucket or any stored file; it returns the environment to the state where writes and deletes are refused. The bucket is left alone deliberately - dropping it would delete every stored avatar.

## 5. Record

Once the step has actually been executed in an environment, record it in the coordination issue with the environment, the date, and the result of the three checks - including the negative one. Not before.
