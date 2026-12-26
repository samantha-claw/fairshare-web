# Runbook: reversing a group archive

**What this is.** `20261226020000_group_archive` made an archived group read-only and shipped **no un-archive path**. There is no RPC, no button and no client call that reverses one. This file records what reversing an archive actually costs, so nobody goes looking for a feature that does not exist and nobody reverses one by accident.

**When a group is archived.** Only when it holds a settlement that was approved or rejected. That was the dead end in #477: the delete guard counted the settled row, the sender could no longer cancel it, and no policy allowed removing it, so the group could never be deleted. Archiving keeps the financial history and takes the group out of the active list.

**How to reverse one.** A manual statement against the database, run by whoever holds the migration role, with the group's id and the reason recorded in the same place the action is taken:

```sql
-- record first: who, when, why, and the group id
UPDATE public.groups
   SET archived_at = NULL,
       archived_by = NULL
 WHERE id = '<group id>';
```

Nothing else needs to change: `archived_at`/`archived_by` are the whole of the state, `my_group_balances()` starts returning the group again as soon as they are null, and `my_archived_groups()` stops. No row is written or deleted by the reversal, and no activity_log entry is created for it - so **the database will not remember that the reversal happened**. That is the reason to record it somewhere else, in the same breath as running the statement.

**What a reversal does not restore.** Anything that happened while the group was archived is not undone: the archive refused every write, so there is nothing to roll back. What it does restore is the ability to write again - expenses, settlements, members, invites - which is the whole point and also the risk: a group that was archived because it could not be deleted becomes writable again, and it still cannot be deleted.

**Why the migration file carries the same sentence.** A comment in `20261226020000_group_archive.sql` once said the column "stays reversible", which was true of the column and false of the product. It now says one-way, and points here. The correction is comment-only: the migration's statements are byte-identical to the applied version, and the ledger keys an applied migration on the version in its filename, not on a checksum of the file - so no environment re-applies anything because of it.
