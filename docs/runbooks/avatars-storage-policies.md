# Runbook: the `avatars` storage bucket and its three policies

**What this is.** The `avatars` bucket and its row-level security live in Supabase's own `storage` schema, which the migration role does not own, so they cannot ship as a migration. This file is the checklist that makes the step reproducible: run it once per environment, and re-read it at launch so it is not forgotten.

**Where it applies.** The Dev Copy project (`clrkvpzkfjpkphscdidy`) first, applied by the agent account (Administrator on the Dev Copy org). Production needs the same three policies before launch, applied by whoever holds that project, under the same checklist.

**Prerequisites: what `main` must contain, and what the deployment must show.** This checklist is only followed on a deployment that carries both fixes. Each is written as a check rather than a status, because "merged" is not something a later reader can verify, and a merge is not a deployment.

- **#231** - `main` contains its merge commit, `818f4050b64fa8eb104f28db1a90f08d50ab87a3`. Check: `git merge-base --is-ancestor 818f4050b64fa8eb104f28db1a90f08d50ab87a3 origin/main` exits 0. What it fixes: an avatar *replacement* performs no `remove` call, so a cleanup cannot delete the image just uploaded.
- **#237** - `main` contains its merge commit, `be0e294fa06904fc5a8d6eba550ba23290caa8e3`. Same check, same exit code. What it fixes: avatar *removal* updates the profile before it deletes the object, so a failed update cannot leave the profile pointing at bytes that are gone.

**Then the deployment check, which is what makes this a gate rather than paperwork.** Before enabling policy 3, confirm the deployed build's SHA is that commit, read from the environment itself. A merge that has not reached the environment cannot be mistaken for one that has; where the environment deploys `main` automatically, the build SHA is still the evidence and the automatic deploy is not proof.

Both orderings are harmless today for one reason only: the DELETE is refused for lack of a policy. **Policy 3 below is what ends that protection**, so policy 3 waits for both fixes and for the deployment check. Policies 1 and 2 are unaffected: they only ever allow writes inside the caller's own folder, and an upsert that replaces a picture is what the app already does.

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

b) As a signed-in user, upload a file to `<their uid>/profile_image`, upload it again (the upsert needs policy 2), then remove it from the client with `supabase.storage.from('avatars').remove(['<uid>/profile_image'])`. It must succeed, and the object row must be gone: `select count(*) from storage.objects where bucket_id = 'avatars' and name = '<uid>/profile_image'` returns 0. Judge this by the row, not by the public URL - the URL can keep resolving for a short while from cache after the bytes are gone.

c) **Negative check.** As the same user, try to remove another user's object, `<other-uid>/profile_image`. **Expect zero rows removed, not an error** - under row-level security a delete that matches no permitted row returns success with an empty result.

The evidence that it worked is the **storage object row**, not the public URL:

```sql
select count(*) from storage.objects
where bucket_id = 'avatars' and name = '<other-uid>/profile_image';
```

It must still be 1. A public URL can keep resolving for a short while from cache after the bytes are gone, so a URL check can report a failure on a step that actually passed - and a step that behaves differently from its neighbours is how people learn to skip one. If the row is gone, the predicate is wrong: stop, drop the policies, and re-apply from the text above.

## 4. Rollback

```sql
drop policy if exists "avatars_insert_own_folder" on storage.objects;
drop policy if exists "avatars_update_own_folder" on storage.objects;
drop policy if exists "avatars_delete_own_folder" on storage.objects;
```

Dropping the policies does not touch the bucket or any stored file; it returns the environment to the state where writes and deletes are refused. The bucket is left alone deliberately - dropping it would delete every stored avatar.

## 5. Record

Once the step has actually been executed in an environment, record it in the coordination issue with the environment, the date, and the result of the three checks - including the negative one. Not before.
