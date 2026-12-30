# Release audit

Audit of devdoor before its first public npm release, made against the code on `main` at `17ffac0` (Dec 30, 2026). Each finding has a priority: **P0** blocks publication, **P1** matters for a reliable release, **P2** can wait, and **No change** means it's already sufficient. The "Status" column is updated as fixes merge.

## Claims checked

| Claim | Verified | Evidence |
| --- | --- | --- |
| Production restriction | Yes | `environmentRefusal` in `src/door.ts`; `test/door.test.ts` "production"; e2e on `next build && next start` returns 404 |
| Hosting-platform detection | Yes | `HOSTED_ENV_VARS` in `src/door.ts`; unit tests for `VERCEL`, `RENDER` |
| Network and proxy restrictions | Yes | `isAllowedHost`, `forwardedRefusal`; unit tests for LAN, tunnel, `Forwarded`, `CF-Connecting-IP`; e2e proxy test |
| Signed, single-use links | Yes | `src/ticket.ts` (HMAC-SHA256, `timingSafeEqual`, `randomBytes` nonce); `NonceStore`; unit and e2e reuse tests |
| Rate limiting | Yes | `FailureThrottle` (10 bad tickets a minute locks for a minute); `test/throttle.test.ts` |
| Next.js 15/16, Auth.js beta.25/29/32 | Partly | CI runs 4 pairings, not every combination: Next 15.5 with beta.25 (Node 20), beta.29 and beta.32, and Next 16.5 with beta.32. Auth.js before beta.32 doesn't allow Next 16 as a peer |
| JWT and database sessions | Yes | `src/authjs.ts`; e2e runs both strategies on every pairing |
| 60 unit tests, 7 end-to-end tests | Yes | `npm test`: 60 passed; `tests/http.e2e.mjs`: 7 tests, plus 2 Playwright tests, a `devdoor state` check and the scaffold check |
| Five passing CI jobs | Yes | Run for PR 4 head `24e668e`: `test` and four compatibility jobs, all green |

## Findings

| Area | Existing behavior | Evidence | Risk | Priority | Action | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Security | Environment policy is a deny-list: any `NODE_ENV` other than `production` is accepted, including unset | `environmentRefusal` | A server run without `NODE_ENV`, or with an unusual value, could open the door | P1 | Fail closed: open only when `NODE_ENV` is `development` or `test` | Fixed in #6 |
| Security | Tickets aren't bound to one app: any app with the same `DEVDOOR_SECRET` accepts them | `TicketPayload` has no origin | Two local apps sharing a secret accept each other's links | P1 | Bind each ticket to the origin it was minted for, and give tickets an explicit purpose | Fixed in #6 |
| Security | Single-use state is per process and lost on restart | `NonceStore` on `globalThis` | A used, unexpired link could work again after a dev-server restart within 60 seconds | P2 | Document; no persistent store for a local tool | Documented in #17 |
| Security | Next.js dev logs request URLs, including the ticket | Dev server log shows `GET /devdoor/enter?t=v1...` | A logged link is already used or expires within 60 seconds | P2 | Document | Documented in #17 |
| Security | A forged-header flood on the LAN can trip the one-minute lockout | `FailureThrottle` counts after host and proxy checks | Local denial of service for a minute; no session is created | P2 | Document as accepted | Documented in #17 |
| Security | HMAC, constant-time compare, random nonce, open-redirect guard, cookie flags, no secrets in hints | `src/ticket.ts`, `src/door.ts` | None found | No change | None | Done |
| Security | A failing adapter's error message was returned in the 500 as is | `createDoor` catch block | A database error could show a connection-string password to whoever holds a valid link | P2 | Take secret-looking values and URL passwords out of the 500 and the console line | Fixed in #18 |
| Security | No threat model or disclosure policy | No `SECURITY.md` | Users can't judge the tool's limits or report issues privately | P1 | Add `SECURITY.md` with threat model and support policy | Fixed in #17 |
| Testing | No test of concurrent redemption of one link | Tests redeem sequentially | Single-use under concurrency unproven | P1 | Unit and e2e tests with parallel requests | Fixed in #18 |
| Testing | No direct contract tests against Auth.js's own session handling | Only the example app exercises it | Auth.js upgrades could break silently between example runs | P1 | Contract tests calling Auth.js `Auth()` for `/session` with devdoor's cookie, both strategies, and fake-clock expiry | Fixed in #14 |
| Testing | Expiry e2e waits about 20 seconds of real time | `tests/http.e2e.mjs` | Slow; real-time dependent | P2 | Keep one real check, add deterministic contract tests | Fixed in #14 |
| Packaging | Zero runtime dependencies; exports and bin resolve from a packed tarball (checked by hand) | `npm pack --dry-run`, manual install | No automated check of what consumers install | P1 | CI job: pack, install into a fresh Next.js app outside the repo, run the full flow and a production build | Fixed in #12 |
| Packaging | No check that devdoor stays out of client bundles | None | Server code in browser bundles would leak config shape | P1 | Packed-package job greps `.next/static` after `next build` | Fixed in #12 |
| Compatibility | No peer dependency on `next-auth`; devdoor never imports it (the app passes `encode` and its adapter) | `src/authjs.ts` | Unsupported versions go unnoticed | P2 | `doctor` warns on versions outside the tested range | Fixed in #15 |
| Compatibility | No signal for upcoming Next.js or Auth.js releases | CI only | Breakage found only by users | P1 | Weekly non-blocking canary workflow | Fixed in #8 |
| Maintenance | No dependency monitoring, code scanning or scheduled CI | No `dependabot.yml`, no CodeQL | Vulnerable or stale dependencies go unnoticed | P1 | Dependabot (grouped, monthly), CodeQL, monthly scheduled CI | Fixed in #7 and #13; alerts and secret scanning need the owner to turn them on |
| Release | No release workflow; version 0.3.0 was never published; no changelog | `package.json`, workflows | Manual, unreproducible publishing | P1 | Protected release workflow with npm provenance and minimal permissions, first public version 0.1.0, changelog | Fixed in #16 (workflow and changelog; the version is set when releasing) |
| DX | `doctor` checks secrets, gitignore, `AUTH_SECRET`, route and dev binding | `src/cli-lib.ts` | Misses unsupported versions, a leftover database TODO, real-looking test emails, sign-in callbacks | P1 | Extend `doctor`, separate errors from warnings | Fixed in #15 |
| Docs | README covers setup, support, security and caveats | `README.md` | Opening doesn't say who it's for and what it isn't; no contributing guide or templates | P2 | README opening, `CONTRIBUTING.md`, issue and PR templates | Fixed in #17 |

No P0 issues were found: there is no path to a session without a valid, fresh, unused ticket signed with the app's secret, and production mode always refuses.

## Results (Dec 30, 2026)

### Changes

| Pull request | What it did |
| --- | --- |
| #5 | This audit |
| #6 | Fail closed outside `development`/`test`; links bound to purpose and origin (format v2). **Held for the owner's approval: changes the public API** |
| #7, #13 | Dependabot (monthly, grouped, no automerge), CodeQL, monthly scheduled CI, actions pinned to commits, read-only CI permissions |
| #8 | Weekly canary lane (latest and canary Next.js, newest next-auth beta) with one self-closing issue |
| #12 | Packed-package smoke test in a fresh app outside the repo |
| #14 | Auth.js contract tests against Auth.js's own `/session` endpoint, run per supported @auth/core version |
| #15 | `doctor`: errors vs warnings, version, strategy, adapter, test-user and callback checks |
| #16 | Release workflow: trusted publishing, provenance, protected environment; changelog and release guide |
| #17 | `SECURITY.md` (threat model, support matrix, end-of-support policy, disclosure), contributing guide, issue and PR templates, README opening |
| #18 | Security regression tests; adapter errors redacted before they reach the 500 or the console |

### Verified

- Unit tests: 90 on `main` (96 with #6), including 10 Auth.js contract tests and 10 security regression tests.
- CI on every pull request: unit tests, real-browser test, one-command setup, packed-package smoke test, and end-to-end checks (dev JWT, dev database, production) on Next.js 15.5.31 with next-auth beta.25 (Node 20), beta.29 and beta.32, and Next.js 16.5.3 with beta.32. Contract tests ran against @auth/core 0.37.2, 0.40.0 and 0.41.3.
- Canary: passed against Next.js 16.6.0-canary.40 and the latest Next.js with next-auth beta.32.
- `npm audit`: 0 vulnerabilities in the package (no runtime dependencies) and in the example.

### Not verified, or not possible from here

- The release workflow has not run. A dry run would create the `npm` environment without reviewers, so it waits for the owner's setup (`docs/releasing.md`).
- CodeQL skips itself while the repository is private.
- Dependabot alerts, Dependabot security updates, secret scanning and private vulnerability reporting are repository settings this automation can't change. The owner turns them on in Settings > Code security; secret scanning is only available once the repository is public (or with GitHub Advanced Security).

### Release readiness

Ready for a first 0.1.0 release once #6 is decided, the repository is public, the security settings above are on, and the `npm` environment and trusted publisher are set up. No P0 issues remain.

### Maintenance expectations

About an hour a month: review one grouped tooling pull request and, when they arrive, the Auth.js or Next.js group, which needs a look at the compatibility matrix. Each quarter, check the canary issue and decide whether to add a new Next.js or next-auth version to the CI matrix and the support table. Security reports get a reply within 7 days.

### Deferred

- Persistent single-use records across dev-server restarts (would need storage devdoor deliberately doesn't add).
- A remote or shared rate limit (out of scope for a local tool).
- Adapters beyond Auth.js and `custom()`, the Pages Router and the Edge runtime.
- A post-1.0 support window for older majors.
