#!/usr/bin/env bash
# Seeds the local stack, serves the app against it, and drives the real login form.
# The password lives only in this process: generated here, exported here, masked in the log,
# never written to a file, a repo or the workflow's environment file.
set -euo pipefail

SEED_PASSWORD="$(openssl rand -hex 24)"
export SEED_PASSWORD
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$SEED_PASSWORD"; fi

eval "$(supabase status -o env | sed 's/^/export /')"

psql "$DB_URL" -v ON_ERROR_STOP=1 -f e2e/seed.sql

export NEXT_PUBLIC_SUPABASE_URL="$API_URL"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
export E2E_EMAIL="e2e@fairshare.test"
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
