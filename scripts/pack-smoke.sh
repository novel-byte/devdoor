#!/usr/bin/env bash
# Packed-package smoke test: what an npm user would get.
#
# Packs devdoor exactly as `npm publish` would, checks what's in the tarball,
# installs it into a brand-new Next.js + Auth.js app outside this repository,
# runs `devdoor init`, signs in through the door on `next dev`, then builds for
# production and checks that the door stays shut and that devdoor's code isn't
# in the browser bundles.
#
# Usage: scripts/pack-smoke.sh   (NEXT_VERSION and NEXT_AUTH_VERSION override the defaults)
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
next_version=${NEXT_VERSION:-16.5.3}
next_auth_version=${NEXT_AUTH_VERSION:-5.0.0-beta.32}
port=${PORT:-3201}
work=$(mktemp -d)
app="$work/app"
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok - $*"; }
cleanup() { [ -n "${server:-}" ] && kill "$server" 2>/dev/null; pkill -P $$ 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT

# 1. Pack.
(cd "$repo" && npm run build >/dev/null && npm pack --silent --pack-destination "$work" >/dev/null)
tarball=$(ls "$work"/devdoor-*.tgz)
pass "packed $(basename "$tarball")"

# 2. Only the files users need, and nothing that looks like a secret or a fixture.
unexpected=$(tar -tzf "$tarball" | grep -vE '^package/(dist/|skills/|README\.md$|LICENSE$|package\.json$)' || true)
[ -z "$unexpected" ] || fail "unexpected files in the tarball: $unexpected"
tar -tzf "$tarball" | grep -qE '(\.env|\.devdoor/|\.tgz$|/test/|/examples/|\.map$)' && fail "tarball contains test, example or env files"
mkdir "$work/unpacked" && tar -xzf "$tarball" -C "$work/unpacked"
if grep -rEq '(DEVDOOR_SECRET|AUTH_SECRET)=[A-Za-z0-9_-]{16,}' "$work/unpacked"; then fail "tarball contains a secret value"; fi
for f in index authjs custom cli; do
  [ -f "$work/unpacked/package/dist/$f.js" ] || fail "dist/$f.js missing"
  [ "$f" = cli ] || [ -f "$work/unpacked/package/dist/$f.d.ts" ] || fail "dist/$f.d.ts missing"
done
pass "tarball holds only dist, skills, README, LICENSE and package.json"

# 3. A fresh app outside the repository.
mkdir -p "$app/app/dashboard" "$app/app/api/auth/[...nextauth]" "$app/lib"
cd "$app"
cat > package.json <<JSON
{ "name": "devdoor-pack-smoke", "private": true, "type": "module",
  "scripts": { "dev": "next dev", "build": "next build", "start": "next start" } }
JSON
cat > auth.ts <<'TS'
import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
export const { handlers, auth } = NextAuth({
  providers: [GitHub({ clientId: "unused", clientSecret: "unused" })],
  session: { strategy: "jwt" },
  trustHost: true,
});
TS
cat > "app/api/auth/[...nextauth]/route.ts" <<'TS'
import { handlers } from "../../../../auth";
export const { GET, POST } = handlers;
TS
cat > app/layout.tsx <<'TSX'
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body>{children}</body></html>);
}
TSX
cat > app/page.tsx <<'TSX'
"use client";
export default function Home() { return <main>Home</main>; }
TSX
cat > app/dashboard/page.tsx <<'TSX'
import { redirect } from "next/navigation";
import { auth } from "../../auth";
export const dynamic = "force-dynamic";
export default async function Dashboard() {
  const session = await auth();
  if (!session?.user) redirect("/");
  return <main>Signed in as {session.user.email}</main>;
}
TSX
# Every public entry point and type must resolve for TypeScript users; next build type-checks this file.
cat > lib/types-check.ts <<'TS'
import { createDoor, refusalHint, type Persona, type DoorAdapter, type RefuseReason } from "devdoor";
import { authjs } from "devdoor/authjs";
import { custom } from "devdoor/custom";
const persona: Persona = { email: "smoke@devdoor.test" };
const adapter: DoorAdapter = custom(async () => ({ cookies: [] }));
const reason: RefuseReason = "production";
export const checks = [createDoor, refusalHint, authjs, persona, adapter, reason];
TS
cat > tsconfig.json <<'JSON'
{ "compilerOptions": { "target": "ES2022", "lib": ["dom", "esnext"], "skipLibCheck": true, "strict": true,
    "noEmit": true, "esModuleInterop": true, "module": "esnext", "moduleResolution": "bundler",
    "resolveJsonModule": true, "isolatedModules": true, "jsx": "react-jsx", "plugins": [{ "name": "next" }] },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"], "exclude": ["node_modules"] }
JSON
printf 'AUTH_SECRET=%s\n' "$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))')" > .env.local
npm install --silent --no-audit --no-fund "next@$next_version" "next-auth@$next_auth_version" react react-dom typescript @types/react @types/node "$tarball" >/dev/null
pass "installed the tarball into a fresh app (next $next_version, next-auth $next_auth_version)"

# 4. The CLI from the tarball sets the app up.
npx --no-install devdoor init >/dev/null
[ -f devdoor.config.ts ] && [ -f app/devdoor/enter/route.ts ] || fail "devdoor init didn't add the config and route"
grep -q '^DEVDOOR_ENABLE=1' .env.local || fail "devdoor init didn't enable the door"
npx --no-install devdoor doctor >/dev/null || fail "devdoor doctor reported problems on a fresh setup"
pass "devdoor init and doctor work"

wait_up() { for _ in $(seq 1 120); do curl -s -o /dev/null "http://localhost:$port/" && return 0; sleep 1; done; fail "server didn't start"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# 5. Sign in through the door on next dev.
./node_modules/.bin/next dev -H localhost -p "$port" > "$work/dev.log" 2>&1 & server=$!
wait_up
[ "$(status "http://localhost:$port/dashboard")" = 307 ] || fail "dashboard should redirect when signed out"
link=$(npx --no-install devdoor url --as admin --to /dashboard --base "http://localhost:$port")
headers=$(curl -s -D - -o /dev/null "$link")
echo "$headers" | grep -q '^HTTP/1.1 303' || fail "door didn't sign in: $headers"
cookie=$(echo "$headers" | grep -i '^set-cookie: authjs.session-token=' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]+);.*/\1/')
[ -n "$cookie" ] || fail "no Auth.js session cookie"
curl -s -H "cookie: $cookie" "http://localhost:$port/dashboard" | grep -q 'admin@devdoor.test' || fail "dashboard didn't see the session"
[ "$(status "$link")" = 404 ] || fail "a used link worked again"
pass "next dev: signed in through the door, dashboard sees the user, link works once"
kill "$server"; wait "$server" 2>/dev/null || true; server=

# 6. Production build: the door stays shut and devdoor stays out of browser bundles.
./node_modules/.bin/next build > "$work/build.log" 2>&1 || { tail -40 "$work/build.log"; fail "next build failed"; }
[ "$(find .next/static -name '*.js' | wc -l)" -gt 0 ] || fail "no browser bundles were built"
grep -rlq 'devdoor' .next/server || fail "expected the door in the server build"
if grep -rlE 'devdoor|DEVDOOR' .next/static >/dev/null 2>&1; then
  grep -rlE 'devdoor|DEVDOOR' .next/static; fail "devdoor code is in the browser bundles"
fi
pass "next build passes type checks, and no browser bundle mentions devdoor"
./node_modules/.bin/next start -H localhost -p "$port" > "$work/start.log" 2>&1 & server=$!
wait_up
link=$(npx --no-install devdoor url --as admin --to /dashboard --base "http://localhost:$port" 2>/dev/null)
headers=$(curl -s -D - -o /dev/null "$link")
echo "$headers" | grep -q '^HTTP/1.1 404' || fail "door opened in production: $headers"
echo "$headers" | grep -qi '^set-cookie' && fail "production door set a cookie"
pass "next start: the door returns 404 and sets no cookie"
echo "packed-package smoke test passed"
