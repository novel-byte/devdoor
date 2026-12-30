# devdoor guide

The details behind the [README](../README.md): every security check, how sessions work, troubleshooting and the tests.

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

**Other limits worth knowing.** Which links were used is remembered in the dev server's memory, so a restart forgets it, and a used link that hasn't expired could work again for the rest of its 60 seconds. `next dev` prints request URLs, links included, to its console; a logged link is already used or about to expire. Someone who can reach the door can trigger the one-minute lockout, though not a session. With database sessions, devdoor signs in as whoever has the persona's email, so use reserved test addresses such as `admin@devdoor.test`. The full threat model, including what each guard is tested by, is in [SECURITY.md](../SECURITY.md), which is also where to report a vulnerability.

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
