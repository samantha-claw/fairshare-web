#!/usr/bin/env bash
# Seeds the local stack, serves the app against it, and drives the real login form.
# The password lives only in this process: generated here, exported here, masked in the log,
# never written to a file, a repo or the workflow's environment file.
set -euo pipefail

SEED_PASSWORD="$(openssl rand -hex 24)"
export E2E_EMAIL="e2e@fairshare.test"
export SEED_PASSWORD
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$SEED_PASSWORD"; fi

eval "$(supabase status -o env | sed 's/^/export /')"

# Create the user through GoTrue rather than by hand: a hand-built auth.users row is a guess at this
# version's schema, and this GoTrue answers a wrong guess with "Database error querying schema".
# The password goes in on stdin, so it is never an argument and never on a command line.
USER_JSON="$(printf '{"email":"%s","password":"%s","email_confirm":true}' "$E2E_EMAIL" "$SEED_PASSWORD" \
  | curl -sS -X POST "$API_URL/auth/v1/admin/users" \
      -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
      -H "Content-Type: application/json" --data-binary @-)"
E2E_USER_ID="$(printf '%s' "$USER_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')"
export E2E_USER_ID

psql "$DB_URL" -v ON_ERROR_STOP=1 -f e2e/seed.sql

export NEXT_PUBLIC_SUPABASE_URL="$API_URL"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
export E2E_BASE_URL="http://127.0.0.1:3100"

npx next build --no-lint
npx next start -p 3100 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 90); do
  if curl -sf -o /dev/null "$E2E_BASE_URL/en/login"; then break; fi
  sleep 1
done

npx playwright test
