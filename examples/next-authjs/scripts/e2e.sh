#!/usr/bin/env bash
# Runs the HTTP end-to-end checks against three servers:
# dev with JWT sessions, dev with database sessions, and a production build.
# Set WITH_BROWSER=1 to also run the Playwright browser test against the first one.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env.local ]; then
  node ../../dist/cli.js init --cwd . >/dev/null
  echo "AUTH_SECRET=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))')" >> .env.local
fi

pids=()
cleanup() { stop; }
trap cleanup EXIT

stop() {
  for p in "${pids[@]:-}"; do pkill -TERM -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done
  pids=()
  sleep 2
}

wait_for() {
  for _ in $(seq 1 120); do
    if curl -s -o /dev/null "$1"; then return 0; fi
    sleep 1
  done
  echo "server at $1 never came up" >&2; return 1
}

./node_modules/.bin/next dev -p 3101 >/tmp/devdoor-dev-jwt.log 2>&1 & pids+=($!)
wait_for http://localhost:3101/
BASE_URL=http://localhost:3101 EXPECT=open node --test tests/http.e2e.mjs
if [ "${WITH_BROWSER:-0}" = "1" ]; then
  BASE_URL=http://localhost:3101 npx playwright test
  out=$(node ../../dist/cli.js state --as admin --to /dashboard --base http://localhost:3101 --cwd .)
  test -s "$out" && grep -q "authjs.session-token" "$out" && echo "ok - devdoor state saved a signed-in storage state"
fi
stop

EXAMPLE_SESSION_STRATEGY=database ./node_modules/.bin/next dev -p 3102 >/tmp/devdoor-dev-db.log 2>&1 & pids+=($!)
wait_for http://localhost:3102/
BASE_URL=http://localhost:3102 EXPECT=open node --test tests/http.e2e.mjs
stop

./node_modules/.bin/next build >/tmp/devdoor-build.log 2>&1
./node_modules/.bin/next start -p 3103 >/tmp/devdoor-prod.log 2>&1 & pids+=($!)
wait_for http://localhost:3103/
BASE_URL=http://localhost:3103 EXPECT=closed node --test tests/http.e2e.mjs
echo "all end-to-end checks passed"
