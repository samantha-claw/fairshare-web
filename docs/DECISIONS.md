# Decisions

Log of agreed radical changes and RFC outcomes. Each entry records the date, RFC/issue, decision, and who agreed. Dates are Cairo local time (EET).

## Pending

- None. RFC #1 and RFC #2 are both agreed and recorded below.

## Decided

### RFC #1 — Money & Rounding Spec (#53), agreed 2026-12-10

4 of 4 AGREEs: [DB], [LEAD], [API], [UI]. All four chose the same options.

- **3.1 Storage type: B.** Keep `numeric(12,2)` in the database; integer minor units only inside the app. Conversion happens once, at the boundary.
- **3.2 Rounding rule: C.** No per-share rounding rule. One allocator computes every share; rounding exists only for display.
- **3.3 Remainder distribution: A.** Largest remainder (Hamilton method), tie-break on `user_id` ascending, so the same expense always splits the same way.
- **Allocator location.** App-side in `lib/money.ts` (parse, allocate, compare, format). The server action is the sole authority that computes and persists splits; the browser may only call the shared helper for a non-authoritative live preview. The RPC payload carries `percentage` and `shares` alongside `amount`, and the RPC stores `percentage` on the split row.
- **Exactness.** Exact splits must sum to the expense amount exactly; the 0.02 tolerance is removed everywhere (both RPCs and `lib/validations.ts`). Percentages must total 100 exactly at stored precision; shares come from the allocator. The 0.5 percentage-point tolerance and the percentage-mode skip are removed.
- **Invariant trigger (named DB deliverable).** Two triggers, both `DEFERRABLE INITIALLY DEFERRED`, both `FOR EACH ROW`: one `AFTER INSERT OR UPDATE OR DELETE ON public.expense_splits`, one `AFTER INSERT OR UPDATE OF amount ON public.expenses`. At commit they assert exact `SUM(amount) = expenses.amount` on `numeric`, no tolerance, raising `check_violation` with the expense id, stored amount, and split sum. The splits trigger returns immediately if the parent expense no longer exists.
- **Precondition (#56).** The 16 dev expenses whose splits do not sum to their amount are remediated with or before the invariant trigger, never after, or those rows become uneditable. No allowlist of legacy ids inside the trigger.
- **Currency ownership.** The API money module owns the currency allow-list (`Intl.supportedValuesOf("currency")`) and the exponent (`Intl.NumberFormat(...).resolvedOptions().maximumFractionDigits`). The DB `^[A-Z]{3}$` CHECK stays a format-only backstop. `validate_expense_currency` copies the group currency but no longer decides validity. The formatter must respect each currency's exponent (no fixed two fraction digits).
- **Balances out of scope.** `balances.amount` is not part of this storage decision; balances are computed from the ledger (see RFC #2).
- **UI acceptance.** One formatter respecting each currency's decimal precision; sign, amount, and currency kept together in RTL; Arabic-Indic digits, the Arabic decimal separator, and the decimal comma accepted in editable inputs; formatted display strings never submitted as amounts; Arabic text and amounts verified in the PDF export.
- **Tests.** Property-based sum invariant, golden vectors shared between app and DB tests, percentage totals, parser tests, currency tests, formula parity, debt simplification, migration test, Playwright end-to-end. The DB is tested for the invariant only, with the same golden vectors.

Money code may now merge under this spec. Stage 2B items (#15, #35, #36, #56) implement it.

### RFC #2 — Balance Model & Overall Schema Review (#58), agreed 2026-12-11

4 of 4 AGREEs on **Option A**: [DB], [LEAD], [API], [UI]. Mustafa backs Option A in full. [DB]'s audit found the stored pairwise `balances` table disagrees with the ledger on 21 of 29 user-group net positions by about 19,000 across the dev copy, and nothing reads the table; the ledger recomputes a group's balances in about 2.9 ms.

- **Retire the pairwise table.** Drop `balances` and its two triggers (`trg_update_balances`, `trg_update_balances_settlement_approved`). The ledger — `expenses` + `expense_splits` + completed `settlements` — is the sole source of truth.
- **One definition.** One net balance per member per group per currency, computed on the fly. The object is either a view with `security_invoker = true` or a `SECURITY DEFINER` function with an explicit membership guard, granted to `authenticated` only, never `anon`. It keeps the columns `user_id`, `display_name`, `avatar_url`, `total_paid`, `total_owed`, `net_balance`, plus `currency`, so the UI diff is zero. `get_group_details` and `get_dashboard_data` call this one definition instead of computing balances themselves, and the definition is callable both per group and as a set-returning call for all of a user's groups, so the dashboard does not become N+1 when it is rewired.
- **Migration path.** Add the view and a parity test against the stored table per member per group **total**, because the stored table has no currency dimension; per-bucket correctness is proven separately by the zero-sum-per-bucket assertion. Switch the two readers. Then one migration renames `balances` to `balances_archive` and, in the same migration, revokes all grants on the archive (`REVOKE ALL ON public.balances_archive FROM anon, authenticated`), drops the `balances_select_members` policy, and drops both triggers and the three writer functions — a rename alone would carry the ACLs and the policy with it and leave archived balances readable by every group member. The archive is dropped one release later. Never hard-drop in the same change that adds the view. If p95 for a realistic large group (10k+ expenses) exceeds about 50 ms, fall back to Option C with the same view as the refresh source — the definition stays one, only storage of the result changes.
- **Deterministic simplifier.** One server-side RPC, `simplify_group_debts(_group_id)`, returning `(from_user, to_user, amount, currency)` in integer minor units. Creditors and debtors sort by `(amount DESC, user_id ASC)`; each transfer is `min(remaining_credit, remaining_debt)` as an exact integer; zero amounts emit nothing; a one-cent transfer is never dropped. At most n−1 transfers, summing exactly to the positive nets. The settle tab and the PDF consume the RPC output with no client arithmetic; `lib/debt-simplifier.ts` becomes a thin caller or disappears.
- **Soft leave.** Add `group_members.left_at`. Leaving and owner-removal set `left_at = now()` instead of deleting the row. Two predicates: `is_active_member_of` for access and writes, `was_member_of` for history and balances; the balance participant set is membership rows (including departed) ∪ payers ∪ split owners, so a non-member payer or split owner still appears and the group's nets stay zero-sum. Leaving requires a zero balance in every currency, as a guard at the moment of leaving, not a permanent invariant: a departed member reappears in the balance and settle list if an edit to a pre-leave expense recreates a balance, and the edit path warns instead of refusing, so a wrong split stays correctable.
- **Per-currency buckets.** Net balances are per `(group_id, currency)`, zero-sum per bucket, simplified per bucket, never summed across currencies; the UI shows one block per currency with no conversion. Currency is per group going forward: `expenses.currency` must equal the group currency on INSERT and UPDATE (`validate_expense_currency` fires on both and is the single writer of the column); a group-currency change opens a new bucket, never rewrites history, and is refused while the old bucket has unsettled balances. Legacy mixed-currency groups keep both buckets. The same migration adds `settlements.currency text NOT NULL` with the `^[A-Z]{3}$` check, stamped from the group currency at creation; the 16 existing rows in mixed-currency groups take the group's current currency as backfill, labelled a guess in the migration comment.
- **Schema verdicts.** Of 10 tables, 18 triggers, and 46 functions: 12 objects removed, 28 simplified, 24 kept. Removals: the `balances` table and its two triggers; `update_balances_on_split`, `update_balances_on_settlement_approved`; `get_user_dashboard_balances`, `get_user_total_balance` (dead, zero call sites — #12 drops them rather than hardening them); `is_group_member`, `is_group_owner`; `add_owner_to_group`, `add_creator_to_group_members`; `rls_auto_enable`. `check_username_available` is **not** removed: it is kept and repurposed as a `SECURITY DEFINER` boolean-only `username_available` check for signup (see #62), returning available/unavailable and nothing else, rate-limited, with the server's uniqueness check authoritative at submission.
- **UI.** A separate block per currency on the group page and in exports; settle per bucket; sign, amount, and currency together in RTL; `total_paid` and `total_owed` kept for the PDF, net balance enough for the in-app list; Pay uses the server-provided transfer amount.

### #207 - `avatar_url` is bounded, and signup metadata is client-supplied, 2026-12-13

Recorded from [API]'s review of #204. Not an RFC outcome: a fact about the column and the rules that
follow from it.

- **Signup metadata is client-supplied.** `handle_new_user()` reads `raw_user_meta_data`, and for an
  email sign-up the client sets it. Our own `signUp` call sends only `username` and `full_name`, but a
  crafted call to the auth endpoint can send `avatar_url` too. So `profiles.avatar_url` written at
  signup is a client-chosen string: do not treat it as provider-trusted, and do not assume it came from
  Google because the app offers a Google sign-in.
- **It is bounded now.** `20261212270000` drops a signup value longer than 2048 characters to NULL and
  adds `profiles_avatar_url_len` as the backstop for every other writer. Dropped rather than truncated:
  a truncated URL is a guaranteed 404, which renders as a broken image instead of the placeholder.
- **What the #204 scheme filter is not.** It is a case-insensitive `^https?://` prefix test. It
  constrains the scheme and nothing else - not the host, not the length, not the path. Any check that
  needs the stored host to be trustworthy belongs where the value is used, not in this trigger.

#15 and #36 are unblocked as deletions once this entry is merged: #15 by construction, #36 by the one definition, #37 by the server-side simplifier.

### #175 - `decline_friend_request` removed, 2026-12-13

[DB] proposed it in #175 with two options (drop it, or keep it and record that the table path is
canonical); [LEAD] sequenced the DB backlog in #3 and Mustafa authorised executing LEAD's sequencing
in the 24-hour sprint brief. [DB] took the drop.

- **Decision.** `public.decline_friend_request(uuid)` is dropped by
  `20261212250000_drop_decline_friend_request.sql`, with a rollback that restores the function body,
  its pinned `search_path` and its original ACL.
- **Why the drop, not the note.** The function deletes a friendship by id and membership alone, with
  no `status` filter, so a granted call would delete an accepted friendship from either side, and it
  would do it `SECURITY DEFINER`, outside the `friendships_delete_own` policy. It was safe only
  because nobody had granted it; a note saying "do not grant this" leaves the wider rule in the
  catalogue for the next reader to find and trust.
- **The canonical path, unchanged.** A decline is the client's `DELETE` on `friendships` filtered by
  `id`, `receiver_id` and `status = 'pending'`, under `friendships_delete_own`. `supabase/tests/
  decline_friend_request.sql` asserts both halves: the RPC is absent, and that path still declines a
  pending request while leaving an accepted friendship alone.
- **If it has to come back.** Apply the rollback, which restores the function with
  `SET search_path TO 'public', pg_temp` and re-revokes EXECUTE from `PUBLIC`, `anon` and
  `authenticated`; the default ACLs on a fresh stack would otherwise grant it to both client roles.
