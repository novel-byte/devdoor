# Security policy

devdoor creates real signed-in sessions for test users, so a mistake in it could let someone sign in to an app they shouldn't. This page says what devdoor protects against, what it doesn't, how to report a problem and which versions get fixes.

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

- Use GitHub's **Report a vulnerability** button on the repository's Security tab (private vulnerability reporting).
- If that button isn't there, open an issue titled "Security contact request" with no details, and a maintainer will reply with a private way to send them.

Never include a live sign-in link, a session cookie, a storage-state file, `DEVDOOR_SECRET`, `AUTH_SECRET` or any other secret in a report. A description of the setup and the steps is enough; if a link is needed, describe how you made it.

We aim to acknowledge a report within 7 days and to ship a fix or a clear answer within 30 days. We'll credit you in the changelog unless you'd rather not be named.

## Supported versions

devdoor is young and has a single maintainer, so only the latest minor release gets security fixes.

| devdoor | Security fixes |
| --- | --- |
| Latest 0.x minor | Yes |
| Older 0.x minors | No: upgrade to the latest |

When devdoor reaches 1.0, the previous major will get security fixes for 6 months after the next major ships.

### Support matrix

What CI tests on every pull request and once a month (see `.github/workflows/ci.yml`):

| | Supported | Tested exactly |
| --- | --- | --- |
| Node.js | 20 and newer | 20, 22 (24 in the release workflow) |
| Next.js | 15.5 to 16.x, App Router, Node.js runtime | 15.5.31, 16.5.3 |
| next-auth | 5.0.0-beta.25 to 5.0.0-beta.32 | beta.25 (with Next 15.5), beta.29 (Next 15.5), beta.32 (Next 15.5 and 16.5) |
| @auth/core | whatever those next-auth versions use | 0.37.2, 0.40.0, 0.41.3 |
| Session strategy | JWT and database | both, on every pairing |

Versions outside this table may work, but nobody has checked. `devdoor doctor` warns about them; that warning means "untested", not "insecure". A weekly canary job tries the latest and canary Next.js with the newest next-auth beta and reports failures in one issue. A new version joins the supported range only after a person adds it to the CI matrix and it passes; the canary never widens the range by itself.

### End of support

- A Next.js or next-auth version leaves the supported range in a minor release of devdoor, never a patch, and the changelog says so.
- We keep a version supported for at least 3 months after its upstream project stops supporting it, unless keeping it would block a security fix.
- Node.js versions are dropped after they reach end of life upstream.

## Threat model

### What devdoor is

A route in your app that, during local development only, turns a short-lived signed link into a normal session for a test user you've named in `devdoor.config.ts`. It exists so coding agents can check signed-in pages without typing passwords.

### What devdoor is not

- **Not a sandbox.** The agent gets a real session in your app, with whatever that test user can do. Give test users only the access you'd give the agent.
- **Not production authentication**, a staging login or a way to share access with people.
- **Not protection against your own machine.** Anyone who can read `.env.local` or run commands as you can make links. That's the same trust level as reading your source code.

### Assets

- The app's sessions (cookies for JWT sessions, rows for database sessions).
- `DEVDOOR_SECRET`, which signs links, and `AUTH_SECRET`, which signs Auth.js sessions.
- Storage-state files written by `devdoor state`, which hold session cookies.

### Who we defend against, and how

| Threat | Defense | Tested by |
| --- | --- | --- |
| The door ships to production by accident | Opens only when `NODE_ENV` is `development` or `test` (unset or any other value keeps it shut), and refuses when any known hosting variable is set (Vercel, Netlify, Render, Fly, Railway, Cloud Run, Lambda, Heroku, Cloudflare Pages, Azure) | `test/door.test.ts`; the example's production build; the packed-package smoke test runs `next build && next start` |
| The door is on but nobody meant it | Refuses unless `DEVDOOR_ENABLE=1` and a secret of at least 32 characters are set | `test/door.test.ts` |
| Another device on the network, or a tunnel such as ngrok | Refuses unless the URL and `Host` are local names, every `x-forwarded-for` entry is loopback, `x-forwarded-host` is local and there's no `Forwarded`, `X-Real-IP`, `CF-Connecting-IP` or `True-Client-IP` from elsewhere | `test/door.test.ts`; the example's proxy-header test |
| A link made for one local app opens another | Each link names its purpose (`devdoor:enter`) and the exact origin it was made for (scheme, host and port); the door refuses a link for any other origin, even with the same secret | `test/door.test.ts`, `test/ticket.test.ts` |
| Someone guesses or forges a link | Links are HMAC-SHA256 signed with `DEVDOOR_SECRET` and compared in constant time; a bad signature is a 404 | `test/ticket.test.ts` |
| A link leaks (logs, history, screenshots) | Links last 60 seconds by default (300 at most) and work once, also when opened many times at the same moment | `test/ticket.test.ts`, `test/security.test.ts`, the example's reuse and concurrency tests |
| Guessing at scale | After 10 bad links in a minute (forged, expired or already used), the door shuts for a minute, even for good links. Missing links, foreign hosts, proxies and unknown personas don't count | `test/throttle.test.ts` |
| A link that redirects somewhere else | Only same-site paths are accepted as redirect targets | `test/door.test.ts` |
| A link asks for a user who isn't configured | Only personas in `devdoor.config.ts` (own properties, not prototype keys) | `test/door.test.ts` |
| A malicious website in the agent's browser | It can't make a valid link without the secret; the door only answers GET and only sets a cookie on success; the response has `Cache-Control: no-store` and `Referrer-Policy: no-referrer` | `test/door.test.ts` |
| Secrets leak through errors or logs | Hints name the refusal reason and the fix, never a secret or a ticket; when the adapter fails, the 500 and the console line have secret-looking env values and connection-string passwords taken out; the success response carries no ticket or secret; `doctor` never prints secret values; no hints are logged in production | `test/security.test.ts`, `test/cli.test.ts` |
| A stale or tampered package | Zero runtime dependencies; the published files are checked by the packed-package smoke test; releases are published from CI with npm provenance | `scripts/pack-smoke.sh`, `.github/workflows/release.yml` |

### Known limits

These are accepted for a local development tool. If one matters for your setup, don't use devdoor there.

- **Header checks can be forged by someone on your network.** `next dev` listens on every interface by default, and a device on your network can send any `Host` or `X-Forwarded-For` it likes. That only gets past checks 4 and 5; it still needs a fresh, unused link signed with your secret. Run `next dev -H localhost` to close this off.
- **Single-use and lockout state live in memory, in one process.** Restarting the dev server forgets which links were used, so a used link that hasn't expired could work again for the rest of its 60 seconds. Running several server processes would give each its own memory. devdoor deliberately doesn't add Redis or a database for this.
- **The dev server logs request URLs.** `next dev` prints the path of each request, including the link. A link in a log is either already used or expires within 60 seconds.
- **The lockout can be triggered by others.** Someone on your network who can reach the door can send 10 bad links and shut it for a minute. No session is created.
- **Auth.js callbacks don't run.** Sessions are made directly, so your `signIn` callback and the first-sign-in branch of your `jwt` callback are skipped. Checks you do there, such as blocking a domain, don't apply to test users; pass claims with the `token` option instead.
- **Database sessions sign in as whoever has the persona's email.** devdoor looks the user up by email and creates one if none exists. If a persona's email belongs to a real person in your dev database, devdoor signs in as them. Use reserved test domains such as `devdoor.test`; `doctor` warns about other domains.
- **Storage-state files are bearer tokens.** `devdoor state` writes them to `.devdoor/` with `0600` permissions; keep `.devdoor/` out of git and delete the files when you're done.

## Safe use, in short

Keep `DEVDOOR_SECRET` and `DEVDOOR_ENABLE` in `.env.local`, run `next dev -H localhost`, use test users with reserved test emails and only the access an agent needs, run `npx devdoor doctor` after setup, and never paste a link or a storage-state file into a chat, issue or pull request.
