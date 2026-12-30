# devdoor

A dev-only sign-in door so coding agents can test the signed-in pages of your own app without typing a password.

```bash
npx devdoor url --as admin --to /dashboard
# http://localhost:3000/devdoor/enter?t=v2.eyJh...  (works once, for 60 seconds)
```

The agent opens that link and lands on `/dashboard`, signed in as your `admin` test user, with a real session made by your own auth library.

- **What it is:** a route in your app plus a CLI that turn a 60-second, single-use signed link into a normal session for a test user you name.
- **Who it's for:** developers who let a coding agent (Claude Code, Codex, Cursor and others) check the signed-in pages of their own app while they build it.
- **What it solves:** agents won't type passwords, so they stop at the login screen. devdoor gives them a way in that needs no password and no change to your auth code.
- **Where it works:** Next.js 15.5 to 16 with Auth.js (next-auth v5 beta), JWT or database sessions, or your own session code through `custom()`. See [Supported setups](#supported-setups).
- **Where it never works:** in production, on a hosting platform, on another machine or through a tunnel. The door answers 404 there. See [Security](#security).
- **What it isn't:** a sandbox or a production login. The agent gets a real session with whatever your test user can do, so give test users only the access you'd give the agent.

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

## Supported setups

| | Supported | Tested in CI |
| --- | --- | --- |
| Auth.js | `next-auth` 5.0.0-beta.25 to beta.32 | beta.25, beta.29, beta.32 |
| Next.js | 15.5 to 16.x, App Router, Node.js runtime | 15.5.31 and 16.5.3 |
| Session strategy | JWT (the Auth.js default) and database | both, on every version |
| Node.js | 20 and newer | 20 and 22 |
| Your own session code | the `custom()` adapter | unit tests |

Not supported yet: `next-auth` v4, the Pages Router, the Edge runtime for the door route (it needs `node:crypto`), Supabase, and other languages. For Laravel, Better Auth and Clerk, use their own tools; the [dev-signin skill](skills/dev-signin/SKILL.md) points agents to them.

## Security

The door is for your own machine. It answers a plain `404` unless every one of these holds:

1. `NODE_ENV` is `development` or `test`. Anything else, including production, unset or an unusual value such as `staging`, keeps it shut, so `next build && next start` never opens it.
2. No hosting platform's environment variable is set (such as `VERCEL`, `NETLIFY`, `RENDER`, `FLY_APP_NAME`, `RAILWAY_ENVIRONMENT`, `K_SERVICE`, `AWS_LAMBDA_FUNCTION_NAME`), so a deployment run in development mode stays shut too.
3. `DEVDOOR_ENABLE=1` is set, and `DEVDOOR_SECRET` is at least 32 characters.
4. The request's URL and `Host` header are `localhost`, `127.0.0.1`, `[::1]` or a `*.localhost` name.
5. No sign of another address or a proxy: `x-forwarded-for` (which Next.js dev fills with the caller's address) is loopback only, `x-forwarded-host` is a local name, and there's no `Forwarded`, `X-Real-IP` or `CF-Connecting-IP` from elsewhere. This turns away tunnels such as ngrok and plain requests from other devices on your network.
6. The ticket's HMAC-SHA256 signature matches, it's under 60 seconds old (300 at most), it hasn't been used before, and it was made for this exact origin (scheme, host and port), so a link for `localhost:3000` doesn't work on another app at `localhost:4000`, even with the same secret.
7. The persona exists, and the redirect target is a same-site path.

After 10 bad tickets in a minute, the door shuts for a minute, even for good ones.

**What it doesn't protect against.** `next dev` listens on every network interface by default. Checks 4 and 5 rely on headers, which a determined attacker on your network can forge, so the real lock is the ticket: they would also need a fresh, unused ticket signed with your `DEVDOOR_SECRET`. Keep that secret in `.env.local`, and run `next dev -H localhost` if you don't need other devices to reach your dev server. Anyone who can already run commands on your machine can mint tickets; devdoor doesn't try to stop that. Saved storage-state files from `devdoor state` are bearer tokens: they go to `.devdoor/` with `0600` permissions, and `.devdoor/` belongs in `.gitignore`.

**Other limits worth knowing.** Which links were used is remembered in the dev server's memory, so a restart forgets it, and a used link that hasn't expired could work again for the rest of its 60 seconds. `next dev` prints request URLs, links included, to its console; a logged link is already used or about to expire. Someone who can reach the door can trigger the one-minute lockout, though not a session. With database sessions, devdoor signs in as whoever has the persona's email, so use reserved test addresses such as `admin@devdoor.test`. The full threat model, including what each guard is tested by, is in [SECURITY.md](SECURITY.md), which is also where to report a vulnerability.

`devdoor doctor` checks your setup without going online. It reports **errors**, which stop the door from working or would leak a secret, and **warnings**, which are worth a look but don't block anything:

- Errors: no or short `DEVDOOR_SECRET`; `DEVDOOR_*` in a committed env file; `.env.local` or `.devdoor/` not in `.gitignore`; no `AUTH_SECRET`; the database route still has its placeholder adapter; the route makes a different kind of session (JWT or database) than your Auth.js config.
- Warnings: Node.js, Next.js or next-auth outside the tested versions (untested, not insecure); the session strategy it found; test-user emails that aren't on a reserved test domain such as `devdoor.test`; `signIn` or `jwt` callbacks devdoor won't run; `NODE_ENV=production` in an env file; a hosting variable in your shell; `next dev` listening on every network interface; no door route; `DEVDOOR_ENABLE` not set.

It exits with code 1 when there are errors, and never prints secret values.

## How the session works

devdoor makes a real session through Auth.js, not a bypass. With JWT sessions it encodes the session cookie with Auth.js's own `encode` and your `AUTH_SECRET`. With database sessions it finds or creates the user and writes a session row through your Auth.js adapter. Your protected pages and `auth()` calls then treat it like any other signed-in user.

**The callback caveat.** No real sign-in happens, so Auth.js's `signIn` callback, the `jwt` callback's first-sign-in run (when `user` and `account` are set) and sign-in `events` don't run. If your app adds data at sign-in, such as a role or a database id, add it to the persona's token:

```ts
authjs({
  strategy: "jwt",
  secret: process.env.AUTH_SECRET!,
  encode,
  token: (persona) => ({ sub: persona.id as string, email: persona.email, name: persona.name, role: persona.role }),
});
```

**Session length.** Sessions last one day by default. Set `maxAge` (seconds) on the adapter, or on a single persona such as `{ email: "...", maxAge: 300 }`. Two Auth.js behaviours apply: it accepts a JWT up to 15 seconds past its expiry to allow for clock differences, and it extends a database session each time it's used, by your Auth.js `session.maxAge`. So a persona's `maxAge` sets how long an unused session lasts.

## When something's wrong

The door always answers a bare `404` to the browser, but in development it prints the reason and the fix on the dev server's console:

```text
[devdoor] 404 (not-enabled): DEVDOOR_ENABLE isn't "1". Add DEVDOOR_ENABLE=1 to .env.local (npx devdoor init does it) and restart the dev server.
```

| Reason | Fix |
| --- | --- |
| `not-enabled`, `no-secret` | Run `npx devdoor init` and restart the dev server |
| `production`, `hosted` | Expected: the door only opens in local development |
| `environment` | Run the app with `next dev`; the door only opens when `NODE_ENV` is `development` or `test` |
| `origin` | Make the link with `--base` set to the address you open, such as `http://localhost:3000` |
| `host`, `forwarded` | Open the link on the machine running the dev server, not through a tunnel |
| `ticket-expired`, `ticket-used` | Get a new link; each works once, for 60 seconds |
| `ticket-invalid` | Run the CLI in the same project folder as the dev server |
| `persona` | Add the persona to `devdoor.config.ts` |
| `locked` | Wait a minute after a run of bad tickets |

If the ticket is valid but the session can't be made, for example because `AUTH_SECRET` is missing, the door answers `500` with the reason, with secret values and connection-string passwords taken out. `devdoor url` also warns when `DEVDOOR_ENABLE` isn't set.

## CLI

```text
devdoor init [--no-scaffold]                  Set up secrets, .gitignore, the route and test users
devdoor url --as <persona> [--to /path]       Print a one-time sign-in link
            [--base http://localhost:3000] [--path /devdoor/enter] [--ttl 60]
devdoor state --as <persona> [-o file]        Sign in with Playwright and save storage state
devdoor doctor                                Check the setup: errors and warnings, offline
```

`DEVDOOR_BASE_URL` and `DEVDOOR_PATH` in `.env.local` change the defaults.

## Tests

```bash
npm test                                      # unit tests and Auth.js contract tests
cd examples/next-authjs && npm ci && ./scripts/e2e.sh
./scripts/pack-smoke.sh                       # the packed tarball in a fresh app
```

The contract tests in `test/authjs-contract.test.ts` ask Auth.js's own session endpoint whether devdoor's cookie signs the user in, for JWT and database sessions, including custom claims, a wrong secret and expiry on a fake clock. `scripts/pack-smoke.sh` packs devdoor as npm would, installs it into a new Next.js app outside the repository, signs in on `next dev`, then checks that `next build` keeps devdoor out of browser bundles and `next start` keeps the door shut.

CI also runs those checks on each supported Next.js and Auth.js pairing. `scripts/scaffold-check.sh` deletes the example's route and test users, runs `devdoor init`, and signs in with what it generated. `e2e.sh` runs the example three times: `next dev` with JWT sessions, `next dev` with database sessions, and a production build, where the door must stay shut. `WITH_BROWSER=1` adds a Playwright test in a real browser; CI runs all of it.

## Not yet

Supabase and other adapters, an MCP server wrapper, and publishing to npm. Contributions welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
