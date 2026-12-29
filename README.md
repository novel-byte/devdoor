# devdoor

A dev-only sign-in door so coding agents can test the signed-in pages of your own app without typing a password.

```bash
npx devdoor url --as admin --to /dashboard
# http://localhost:3000/devdoor/enter?t=v1.eyJw...  (works once, for 60 seconds)
```

The agent opens that link and lands on `/dashboard`, signed in as your `admin` test user, with a real session made by your own auth library.

## Why

Coding agents now refuse to type passwords, even for test accounts on localhost, so they stall at the login wall the moment they need to check a signed-in page ([anthropics/claude-code#78160](https://github.com/anthropics/claude-code/issues/78160), [#99908](https://github.com/anthropics/claude-code/issues/99908)). Teams end up hand-writing a dev-login endpoint in every project. Laravel already has packages for this ([laravel-agent-auth](https://packagist.org/packages/alexeyplodenko/laravel-agent-auth), [laravel-login-link](https://github.com/spatie/laravel-login-link)); devdoor brings the same idea to JavaScript apps, starting with Auth.js.

## What's in the box

| Part | What it does |
| --- | --- |
| `createDoor()` | A `GET` handler (web `Request` in, `Response` out) that checks a ticket, creates a session and redirects |
| `devdoor/authjs` | Auth.js (NextAuth v5) adapter for JWT and database sessions |
| `devdoor/custom` | Wraps your own "create session" function |
| `devdoor` CLI | `init`, `url`, `state` (Playwright storage state) and `doctor` |
| [`skills/dev-signin`](skills/dev-signin/SKILL.md) | An Agent Skill that tells any agent how to sign in, which tool fits which stack, and what never to do |

## Quick start (Next.js + Auth.js)

devdoor isn't published to npm yet. Until it is, install it from this repository.

```bash
npm install -D github:novel-byte/devdoor
npx devdoor init
```

`init` does the whole setup in one go, and never overwrites a file you already have:

- adds `DEVDOOR_SECRET` and `DEVDOOR_ENABLE=1` to `.env.local`, and `.env.local` and `.devdoor/` to `.gitignore`
- adds `devdoor.config.ts` with two test users, `admin` and `member`
- adds the sign-in route at `app/devdoor/enter/route.ts` (or `src/app/...`), wired to Auth.js

If your Auth.js config uses database sessions, the route has one TODO: pass it the same adapter you give `NextAuth({ adapter })`. Edit the test users so their emails match your seed data. Then start your dev server and run:

```bash
npx devdoor url --as admin --to /dashboard
```

For other setups, run `npx devdoor init --no-scaffold` and mount the door yourself:

```ts
// app/devdoor/enter/route.ts  (not "_devdoor": Next.js never routes folders that start with "_")
import { createDoor } from "devdoor";
import { authjs } from "devdoor/authjs";
import { encode } from "next-auth/jwt";
import { personas } from "../../../devdoor.config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createDoor({
  personas,
  adapter: authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode }),
  // database sessions: authjs({ strategy: "database", adapter: yourAuthjsAdapter })
  // your own session code: custom(...) from "devdoor/custom"
});
```

Then copy `skills/dev-signin` into your agent's skills folder (for Claude Code, `.claude/skills/dev-signin/`), or point your `AGENTS.md` at it.

A full working app is in [`examples/next-authjs`](examples/next-authjs): GitHub-only sign-in, so there's no password form at all. Its [before-and-after demo](examples/next-authjs/DEMO.md) shows an agent stuck at the login wall without devdoor, then finding a bug on a signed-in page with it.

## How it stays safe

The door is for your own machine. It answers a plain `404` unless every one of these holds:

1. The app isn't in production mode (`NODE_ENV !== "production"`), so `next build && next start` keeps it shut.
2. `DEVDOOR_ENABLE=1` is set, and `DEVDOOR_SECRET` is at least 32 characters.
3. The request's URL and `Host` header are `localhost`, `127.0.0.1`, `[::1]` or a `*.localhost` name.
4. The ticket's HMAC-SHA256 signature matches, it's under 60 seconds old (300 at most), and it hasn't been used before.
5. The persona exists, and the redirect target is a same-site path.

The ticket is the real lock. Next.js route handlers can't reliably see the caller's IP address, so devdoor doesn't claim a loopback check; if you run `next dev` on `0.0.0.0`, a device on your network would still need a valid, fresh ticket signed with your secret.

`devdoor doctor` checks that the secret and saved sessions stay out of git and that `DEVDOOR_*` isn't in a committed env file. Saved storage-state files are bearer tokens: they go to `.devdoor/` with `0600` permissions.

## CLI

```text
devdoor init [--no-scaffold]                  Set up secrets, .gitignore, the route and test users
devdoor url --as <persona> [--to /path]       Print a one-time sign-in link
            [--base http://localhost:3000] [--path /devdoor/enter] [--ttl 60]
devdoor state --as <persona> [-o file]        Sign in with Playwright and save storage state
devdoor doctor                                Check secrets and saved sessions stay out of git
```

`DEVDOOR_BASE_URL` and `DEVDOOR_PATH` in `.env.local` change the defaults.

## Tests

```bash
npm test                                      # unit tests: tickets, every guard, adapters, CLI
cd examples/next-authjs && npm ci && ./scripts/e2e.sh
```

`scripts/scaffold-check.sh` deletes the example's route and test users, runs `devdoor init`, and signs in with what it generated. `e2e.sh` runs the example three times: `next dev` with JWT sessions, `next dev` with database sessions, and a production build, where the door must stay shut. `WITH_BROWSER=1` adds a Playwright test in a real browser; CI runs all of it.

## Not yet

Supabase and other adapters, an MCP server wrapper, and publishing to npm. Contributions welcome.

## License

MIT
