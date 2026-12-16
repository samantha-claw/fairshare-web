# Runbook: the `avatars` storage bucket and its four policies

**What this is.** The `avatars` bucket and its row-level security live in Supabase's own `storage` schema, which the migration role does not own, so they cannot ship as a migration. This file is the checklist that makes the step reproducible: run it once per environment, and re-read it at launch so it is not forgotten.

**Where it applies.** The Dev Copy project (`clrkvpzkfjpkphscdidy`) first, applied by the agent account (Administrator on the Dev Copy org). Production needs the same four policies before launch, applied by whoever holds that project, under the same checklist.

**Prerequisites: what `main` must contain, and what the deployment must show.** This checklist is only followed on a deployment that carries both fixes. Each is written as a check rather than a status, because "merged" is not something a later reader can verify, and a merge is not a deployment.

- **#231** - `main` contains its merge commit, `818f4050b64fa8eb104f28db1a90f08d50ab87a3`. Check: `git merge-base --is-ancestor 818f4050b64fa8eb104f28db1a90f08d50ab87a3 origin/main` exits 0. What it fixes: an avatar *replacement* performs no `remove` call, so a cleanup cannot delete the image just uploaded.
- **#237** - `main` contains its merge commit, `be0e294fa06904fc5a8d6eba550ba23290caa8e3`. Same check, same exit code. What it fixes: avatar *removal* updates the profile before it deletes the object, so a failed update cannot leave the profile pointing at bytes that are gone.

**Then the deployment check, which is what makes this a gate rather than paperwork.** Before enabling policy 3, confirm the deployed build's SHA is that commit, read from the environment itself. A merge that has not reached the environment cannot be mistaken for one that has; where the environment deploys `main` automatically, the build SHA is still the evidence and the automatic deploy is not proof.

Both orderings are harmless today for one reason only: the DELETE is refused for lack of a policy. **Policy 3 below is what ends that protection**, so policy 3 waits for both fixes and for the deployment check. Policies 1 and 2 are unaffected: they only ever allow writes inside the caller's own folder, and an upsert that replaces a picture is what the app already does.

## Status: what is live, what was tested, and what is not established

Three separate facts. They are kept apart on purpose, because one of them has already been read as if it proved another.

**1. What is live.** On the Dev Copy project (`clrkvpzkfjpkphscdidy`), all four policies in this file are applied - `avatars_insert_own_folder`, `avatars_update_own_folder`, `avatars_select_own_folder`, `avatars_delete_own_folder` - all `authenticated`, all bucket-scoped, all own-folder. Verified by reading `pg_policies` after applying them, not by reading the editor's success message.

**2. The deployment prerequisite is closed by the owner's acceptance of the record - not by a verification.** The prerequisite above requires the deployed build's SHA **read from the environment**, and it says in as many words that an automatic deploy is not proof. That read was never done, and it cannot be done from this lane: the deployment URL returns a `302` to Vercel SSO, so the build is behind Vercel Authentication. The owner was shown that position and accepted the deployment record below as sufficient. **That acceptance is the basis on which this prerequisite is closed: his judgement on the available evidence, not a confirmation that anyone read the build from the hosting account.** A later reader should be able to see which of the two it was, because it decides how much weight the closure carries.

What does exist is a GitHub deployment record, and it is worth keeping as exactly that: deployment `8520260047`, ref and SHA `be0e294fa06904fc5a8d6eba550ba23290caa8e3` (#237's merge commit), creator `vercel[bot]`, environment labelled `Production`, `production_environment: false`, status `success` at 22:07:40Z, deployment URL `https://fairshare-aqfwjzqeh-samantha-claws-projects.vercel.app`.

It says a deployment of that commit was reported successful. It **names a commit, not a backend**: nothing in it says which Supabase project that build was configured against, and its environment is labelled `Production` on a document whose subject is the Dev Copy. It is the automatic-deploy record the prerequisite rules out as proof on its own, which is why the closure rests on the owner's acceptance and not on the record.

The environment read is not merely undone - it is currently blocked from this lane. Fetching that deployment URL returns a `302` to Vercel SSO: the deployment is behind Vercel Authentication, so confirming the build from the environment needs account access this lane does not have. Whoever holds that account can close the prerequisite by reading the build from it and recording the SHA here.

**The commit does contain both fixes, and the graph is the evidence for that part.** Both checks pass against that one commit:

```
git merge-base --is-ancestor 818f4050b64fa8eb104f28db1a90f08d50ab87a3 be0e294fa06904fc5a8d6eba550ba23290caa8e3   # #231 -> exits 0
git merge-base --is-ancestor be0e294fa06904fc5a8d6eba550ba23290caa8e3 origin/main                              # #237 -> exits 0
```

`be0e294f` is the merge of #237, whose first parent is `818f4050`, the merge of #231. So the commit the deployment record names is a descendant of both merge commits: one build, containing both fixes. That is a statement about history. It is not a statement about which build the Dev environment is running, which is the open question.

**The consequence, stated rather than left implied.** Policy 3 (the DELETE policy) is live on the Dev Copy, and the deployed-build confirmation behind it rests on the owner's acceptance of the record rather than on a read from the environment. If the Dev deployment does not carry #237, then a removal deletes the object before the profile update lands, and a failed update leaves the profile pointing at bytes that are gone in a public bucket. That is the state as it stands: a live delete grant on a Dev Copy, over a build confirmed by acceptance rather than by inspection. It is a state the owner accepted, with the residual risk named here rather than assumed away.

**3. What the removal test exercised, and what it did not.** The removal and the cross-user denial were verified by calling the **Supabase storage API directly**, with real user JWTs against the Dev Copy storage endpoint and two temporary users. That exercises the policies and row-level security, which is what they exist to do. **It does not exercise the deployed app's code path.** Nothing here is evidence that avatar removal works end to end through the app on Dev; that is its own check, against the deployed build, and it is not established by this test.

**What must not be inferred.** A policy being live says nothing about which build is deployed. Do not infer a build SHA from the policy state, and do not let a successful removal at the storage API imply the app prerequisite was met.

## 1. The bucket

`avatars`, **public**. Public read is what `getPublicUrl()` relies on, so the bucket's own reads are not policy-gated.

**A SELECT policy is still required, and this file originally said it was not. That was wrong, and execution is what disproved it.** The storage API resolves an object by a SELECT before it deletes it, so with a delete grant and no read visibility the delete is a **silent no-op**: the call returns `200` with an empty array, nothing is removed, and nothing reports a failure. That is the exact failure shape this whole area has been bitten by - success reported for work that did not happen - so it is written down here rather than left to be rediscovered.

The fourth policy is in section 2b. The owner approved it by name at 00:24 EET, and it is applied on the Dev Copy with the other three. Without it a user's own delete does not work: the delete grant alone is not enough.

On Dev the bucket already exists. On a fresh project create it first:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 5242880,
        array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'])
on conflict (id) do nothing;
```

The last two columns are #33's hardening and are explained in section 1b. A project created from the
statement above gets them from the start; the Dev Copy got them by the `update` in 1b.

## 1b. The size cap and the image-type allowlist (#33), applied on the Dev Copy 2026-12-16

**What was there before.** `file_size_limit` and `allowed_mime_types` were both `NULL` on the Dev Copy:
the bucket accepted any file type at any size. The app's own checks in `use-profile-edit.ts` are
client-side, so they bound an honest client and nothing else.

**What was applied, on the Dev Copy project only, by the agent account.** One statement, no policy
changed, `public` unchanged:

```sql
update storage.buckets
   set file_size_limit    = 5242880,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif']
 where id = 'avatars';
```

5 MiB matches the client's own 5 MB check. The six types cover what browsers and phones produce.

**What this narrows, deliberately.** `image/svg+xml` passes the client's `startsWith("image/")` test and
is refused after this. An SVG served from a public storage domain can carry script, so refusing it is
the point; it is written down because it is a behaviour change, not a limit anyone asked for.

**Verified, and as whom.** Read back: `avatars | public=true | 5242880 | image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif`.
Then, inside a transaction that rolled back: as an `authenticated` user, an insert under that user's own
folder was allowed; the same user inserting under another user's folder was refused with `42501 new row
violates row-level security policy`; and `anon` inserting at all was refused the same way. Nothing
persisted.

`anon` holding a table-level INSERT grant on `storage.objects` while being refused by policy is worth
keeping in view: the refusal rests on the absence of a policy for that role, not on the grant.

**What this does not establish.** `file_size_limit` and `allowed_mime_types` are enforced by the Storage
API at upload time, not by a database constraint. The check above proves the configuration is set and
that the policies behave; it does not prove a 9 MB upload is refused. That needs an upload through the
storage endpoint with a real session, which is the same shape of test section 3 describes for the
policies.

**Rollback.** `update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'avatars';`
restores exactly what was there before. Nothing else changes.

**Not done, and not this step's to do.** The bucket stays `public`. Making it private breaks
`getPublicUrl()` in the app, so it is an app change plus a decision about whether avatars should be
public at all - a product and privacy question, not a configuration one, and it is still open on #33.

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

## 2b. The fourth policy

Approved by the owner explicitly at 00:24 EET, by name, with the same scoping. The approval is his decision and nothing else's. The review asked for three things before it went in: that the policy be stated in this file rather than added silently to a document that said three, that its exposure be analysed, and that the earlier claim that no SELECT policy was needed be corrected rather than left standing. All three are done here. It is part of the set now and is applied on the Dev Copy alongside the other three.

```sql
-- 4. Read visibility: the storage API looks the object up before it deletes it.
drop policy if exists "avatars_select_own_folder" on storage.objects;
create policy "avatars_select_own_folder" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
```

Same shape as the other three: bucket-scoped, `authenticated` only, own folder, no wildcard. It adds no exposure the bucket does not already have, because the bucket is public and the bytes are already readable by URL; what it adds is row visibility inside the API, which is what the delete path needs.

**Measured on the Dev Copy, with two real users and real sessions**, rather than argued, and re-measured with this fourth policy live:

- With the three policies and no SELECT policy: B could not delete B's own object. `remove` returned `200` with `[]`, the row stayed, and B's list of the bucket was empty while a direct GET of the same object returned the bytes.
- With this fourth policy added temporarily: B's list showed the object, B's own delete succeeded and the row went, and A's delete of B's object still returned `[]` with B's row intact.
- With the fourth policy applied as part of the set: D's own delete returned `200` with the object and the row was gone; C's delete of D's object returned `[]` and D's row survived. Both halves hold together.

## 3. Verification

Three checks. The third is the one that proves the policies are scoped rather than merely present.

```sql
-- a) The three policies exist on the right table, with the right command and role.
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
```

b) **Positive check.** As a signed-in user, upload a file to `<their uid>/profile_image`, upload it again (the upsert needs policy 2), then remove it from the client with `supabase.storage.from('avatars').remove(['<uid>/profile_image'])`. It must succeed, and the object row must be gone: `select count(*) from storage.objects where bucket_id = 'avatars' and name = '<uid>/profile_image'` returns 0. Judge this by the row, not by the public URL - the URL can keep resolving for a short while from cache after the bytes are gone.

**Read the response, not just the status.** A `200` whose body is an empty array means nothing was deleted, which is what a missing SELECT policy looks like from the client. The check is the row count, and a zero-row result is a failure of this step, not a pass.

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
