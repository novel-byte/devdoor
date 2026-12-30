#!/usr/bin/env bash
# Checks that "devdoor init" sets up a working door on its own:
# removes the example's route and config, runs init, then signs in over HTTP.
set -euo pipefail
cd "$(dirname "$0")/.."

backup=$(mktemp -d)
cp devdoor.config.ts "$backup/"
cp app/devdoor/enter/route.ts "$backup/"
pid=""
restore() {
  if [ -n "$pid" ]; then pkill -TERM -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; fi
  cp "$backup/devdoor.config.ts" devdoor.config.ts
  mkdir -p app/devdoor/enter && cp "$backup/route.ts" app/devdoor/enter/route.ts
}
trap restore EXIT

rm devdoor.config.ts app/devdoor/enter/route.ts
if [ ! -f .env.local ]; then
  echo "AUTH_SECRET=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))')" > .env.local
fi
node ../../dist/cli.js init --cwd . | tee /tmp/devdoor-init.log
grep -q "Created devdoor.config.ts" /tmp/devdoor-init.log
grep -q "Created app/devdoor/enter/route.ts" /tmp/devdoor-init.log

./node_modules/.bin/next dev -p 3104 >/tmp/devdoor-scaffold.log 2>&1 & pid=$!
for _ in $(seq 1 120); do curl -s -o /dev/null http://localhost:3104/ && break; sleep 1; done
# The generated config has no short-lived "brief" persona, so skip the expiry check here.
SKIP_EXPIRY=1 BASE_URL=http://localhost:3104 EXPECT=open node --test tests/http.e2e.mjs
echo "ok - devdoor init scaffolded a working door"
