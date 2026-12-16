# Table privileges

Route A, decided on #14: `authenticated` gets the table privileges the app uses directly, and RLS is
the row-level boundary. It is on for every table in `public`, and `supabase/tests/grant_matrix.sql`
fails CI if a new one arrives without it. `anon` gets nothing on any table in `public`. Anything that
moves money stays inside the `SECURITY DEFINER` RPCs, which derive the actor from `auth.uid()` and need
no table privilege of their own.

The source of truth is `supabase/migrations/20261211210000_grant_matrix.sql`, amended by
`20261212370000_membership_insert_only_via_rpc.sql` for `group_members` (#41). It is asserted twice on
every pull request: by the guard inside that migration, and by
`supabase/tests/grant_matrix.sql`, which runs in the Migrations job after every migration has applied.
A privilege that drifts fails CI.

## The matrix

| table | `authenticated` | why |
| --- | --- | --- |
| `profiles` | SELECT, INSERT, UPDATE | own profile read and edit; the INSERT is for the post-auth profile write (#42) |
| `friendships` | SELECT, UPDATE, DELETE | friend list, accept/reject, remove |
| `group_members` | SELECT | member lists; membership rows are written by `add_member_to_group` and (from #40) `create_group`, never by the browser (#41) |
| `groups` | SELECT, INSERT, DELETE | group pages, create group, owner deleting a group |
| `notifications` | SELECT, UPDATE | the bell, the notifications page, mark-as-read |
| `expenses` | SELECT | group page, all-expenses modal, profile totals |
| `expense_splits` | SELECT | profile totals |
| `settlements` | SELECT | profile totals |
| `activity_log` | none | written by the RPCs since #28, never read from the browser |
| `balances` | none | the balance RPCs compute from the ledger (#12) |

`service_role` keeps SELECT, INSERT, UPDATE and DELETE on every table: it is the server-side key, not a
browser caller. `anon` keeps nothing.

No client role holds TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any table (#54).

## Adding a table

1. Create it in a migration with `ENABLE ROW LEVEL SECURITY`. Default privileges give `authenticated`
   SELECT and `service_role` full DML, and give `anon` nothing, so a new table is readable by every
   signed-in user until a policy narrows it. The enable is what makes that policy the boundary.
2. If the browser needs to write it, add an explicit `GRANT` in a migration **and** an RLS policy that
   constrains the write. Both, or neither: with RLS on, a grant with no policy is refused at runtime,
   and a policy without a grant is inert. With RLS off the grant alone is the whole boundary, which is
   why the suite asserts the enable separately from the matrix.
3. Add the row to the matrix in the grant-matrix migration's guard and to `grant_matrix.sql`, or CI
   fails on the new table. That is deliberate: a new table should not appear without someone deciding
   what it is for. CI also fails if it has no `ENABLE ROW LEVEL SECURITY`, so the order to write a
   table in is: create, enable RLS, grant, policy.

## Why the defaults matter

Supabase's default privileges grant ALL on new tables in `public` to `anon`, `authenticated` and
`service_role`. That is how a table added by a later migration reopens this whole issue: it is born
readable by `anon` and writable by every signed-in user. `20261211210000_grant_matrix.sql` changes the
defaults for the migration role so a new table is born with `authenticated` SELECT only. If a future
object is created by a different role, the grant-matrix test fails on ownership rather than letting a
default quietly re-grant, because `REVOKE` on an object the migration role does not own is a warning
and not an error.

## The rollback

The rollback puts the strict pre-#14 state back: no SELECT, INSERT, UPDATE or DELETE for either client
role. It deliberately does not restore the blanket default privileges, because those are the defect.
