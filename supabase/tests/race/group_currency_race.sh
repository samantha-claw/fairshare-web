#!/usr/bin/env bash
# [DB] #435: the concurrency proof for the group-currency lock, as a runnable script rather than a
# sentence in a PR.
#
# WHY THIS IS NOT IN THE SQL SUITE. `supabase/tests/*.sql` runs one file per `psql` invocation, one
# session each, and a race needs two sessions that hold locks at the same time. So the race is proven
# here, on a database that is already migrated, and the SQL suite does not pretend to cover it - the
# two `prosrc LIKE '%FOR SHARE%'` assertions that used to sit in `group_currency_change.sql` were
# removed in review, because a string match is not coverage.
#
# WHAT IT PROVES. `group_currency_guard` counts live rows, and a count takes no lock on rows that do
# not exist yet - so on its own it would let a currency change and a first expense both commit. The
# ordering comes from the group row: `change_group_currency` locks it `FOR UPDATE`, and both triggers
# that stamp a currency (`validate_expense_currency`, `set_settlement_currency`) lock it `FOR SHARE`
# before reading it. This script makes both orders happen and checks the outcome of each:
#
#   order 1  the change commits first -> the expense INSERT blocks, then lands stamped with the NEW
#            currency (measured: 3030 ms blocked)
#   order 2  the expense commits first -> the change blocks, then fails P0254 with
#            `expenses=1 settlements=0`, and the group's currency does not move (measured: 3025 ms)
#
# USAGE. Point it at a migrated database with a superuser connection, e.g. the local CI stack:
#
#   PGHOST=localhost PGPORT=54322 PGUSER=postgres ./supabase/tests/race/group_currency_race.sh
#
# It creates its own fixtures and deletes them at the end, including on failure (`trap ... EXIT`).
#
# ON TIMING, BECAUSE A GREEN RUN MUST MEAN SOMETHING. The race window is a `pg_sleep 4` inside each
# holder's transaction, and the other side is expected to block on the group row for most of it. The
# sleeps are not the assertion: each order also checks that the waiting side ACTUALLY WAITED, and fails
# if it did not. A run where the two sessions did not overlap - a scheduling hiccup, a lock that was
# never taken - therefore goes red instead of passing because the race never happened. That is the
# failure mode this guards against: a concurrency test that quietly stops testing concurrency.
#
# MIN_BLOCK_MS is the floor for "it really waited". The holder sleeps 4s and the waiter starts after
# 1s, so a correct run blocks for about 3s; 1000ms leaves room for a slow runner without accepting a
# run where the two never met.
set -u
PSQL=${PSQL:-psql}
DB=${PGDATABASE:-postgres}
U1=14141414-1414-1414-1414-141414141401
G1=14141414-1414-1414-1414-1414141414a1
G2=14141414-1414-1414-1414-1414141414a2
E1=14141414-1414-1414-1414-1414141414e1
E2=14141414-1414-1414-1414-1414141414e2
HOLD=4
MIN_BLOCK_MS=${MIN_BLOCK_MS:-1000}
fail=0

cleanup() {
  $PSQL -d "$DB" -q -c "
    DELETE FROM public.expense_splits WHERE expense_id IN ('$E1','$E2');
    DELETE FROM public.expenses WHERE id IN ('$E1','$E2');
    DELETE FROM public.activity_log WHERE group_id IN ('$G1','$G2');
    DELETE FROM public.group_members WHERE group_id IN ('$G1','$G2');
    DELETE FROM public.groups WHERE id IN ('$G1','$G2');
    DELETE FROM public.profiles WHERE id = '$U1';
    DELETE FROM auth.users WHERE id = '$U1';" >/dev/null 2>&1
}
trap cleanup EXIT
cleanup

$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 <<SQL
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('$U1','race@example.test','{"username":"race_u1"}') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.profiles (id, username, display_name) VALUES ('$U1','race_u1','Race U1') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.groups (id, name, owner_id, currency) VALUES ('$G1','race 1','$U1','EGP'), ('$G2','race 2','$U1','EGP');
INSERT INTO public.group_members (group_id, user_id, role) VALUES ('$G1','$U1','owner'), ('$G2','$U1','owner');
SQL

JWT="{\"sub\":\"$U1\",\"role\":\"authenticated\"}"
CLAIM="SELECT set_config('request.jwt.claims', '$JWT', true);"

echo "=== order 1: the currency change commits first, the expense insert waits"
( $PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -c "BEGIN; $CLAIM SELECT public.change_group_currency('$G1','USD'); SELECT pg_sleep($HOLD); COMMIT;" > /tmp/gcr-a1.log 2>&1 ) &
APID=$!
sleep 1
START=$(date +%s%N)
$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date) VALUES ('$E1','$G1','Race one',10.00,'EGP','$U1','equal','$U1',current_date); INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES ('$E1','$U1',10.00); COMMIT;" > /tmp/gcr-b1.log 2>&1
RC=$?; END=$(date +%s%N); wait $APID
BLOCKED=$(( (END-START)/1000000 ))
GROUP=$(  $PSQL -d "$DB" -At -c "SELECT currency FROM public.groups   WHERE id='$G1'")
EXPENSE=$($PSQL -d "$DB" -At -c "SELECT currency FROM public.expenses WHERE id='$E1'")
echo "  insert exit=$RC, blocked ${BLOCKED} ms; group=$GROUP expense=$EXPENSE"
[ "$RC" = 0 ] && [ "$GROUP" = "USD" ] && [ "$EXPENSE" = "USD" ] || { echo "  FAILED: expected the insert to land stamped USD after waiting"; fail=1; }
[ "$BLOCKED" -ge "$MIN_BLOCK_MS" ] || { echo "  FAILED: the insert waited only ${BLOCKED} ms (< ${MIN_BLOCK_MS}); the two sessions did not overlap, so this run proves nothing"; fail=1; }

echo "=== order 2: the expense insert commits first, the currency change waits"
( $PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date) VALUES ('$E2','$G2','Race two',10.00,'EGP','$U1','equal','$U1',current_date); INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES ('$E2','$U1',10.00); SELECT pg_sleep($HOLD); COMMIT;" > /tmp/gcr-b2.log 2>&1 ) &
BPID=$!
sleep 1
START=$(date +%s%N)
# VERBOSITY=verbose makes psql print the SQLSTATE with the message, which is what order 2 asserts on.
$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "BEGIN; $CLAIM SELECT public.change_group_currency('$G2','USD'); COMMIT;" > /tmp/gcr-a2.log 2>&1
RC=$?; END=$(date +%s%N); wait $BPID
BLOCKED=$(( (END-START)/1000000 ))
GROUP=$($PSQL -d "$DB" -At -c "SELECT currency FROM public.groups WHERE id='$G2'")
CODE=$(grep -o 'P0254' /tmp/gcr-a2.log | head -1)
echo "  change exit=$RC, waited ${BLOCKED} ms, code=${CODE:-none}; group=$GROUP"
[ "$RC" != 0 ] && [ "${CODE:-}" = "P0254" ] && [ "$GROUP" = "EGP" ] || { echo "  FAILED: expected the change to be refused with P0254 and the group to stay EGP"; fail=1; }
[ "$BLOCKED" -ge "$MIN_BLOCK_MS" ] || { echo "  FAILED: the change waited only ${BLOCKED} ms (< ${MIN_BLOCK_MS}); the two sessions did not overlap, so this run proves nothing"; fail=1; }

if [ "$fail" = 0 ]; then
  echo "RACE PROOF PASSED: both orders exercised and both waited at least ${MIN_BLOCK_MS} ms"
else
  echo "RACE PROOF FAILED"
fi
exit $fail
