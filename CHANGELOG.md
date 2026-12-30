# Changelog

All notable changes to devdoor. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [semantic versioning](https://semver.org) (see `docs/releasing.md` for what that means below 1.0).

0.1.0 is the first npm release. Earlier version numbers in `package.json` (up to 0.3.0) were only ever used inside the repository.

## Unreleased

### Changed

- A short terminal recording near the top of the README shows the example app before and after devdoor.
- More npm keywords, so people searching for Next.js, Auth.js and coding-agent tools find devdoor.
- The quick start shows `npx skills add novel-byte/devdoor` for adding the skill to an agent.

## 0.1.1 - 2026-12-30

### Changed

- The README is much shorter. The full security checks, session details, troubleshooting and test notes are now in `docs/guide.md`. It keeps a short "Why" and a pointer for Laravel, Better Auth and Clerk users.

## 0.1.0 - 2026-12-30

### Added

- A dev-only sign-in door for Next.js App Router apps: `createDoor()` with the `authjs()` adapter (JWT and database sessions) and a `custom()` adapter for other session systems.
- The `devdoor` CLI: `init` (one-command setup), `url` (one-time sign-in link), `state` (Playwright storage state) and `doctor`.
- The `dev-signin` Agent Skill, which tells coding agents how to sign in to a local app.
- `devdoor doctor` reports errors and warnings separately, works offline and never prints secret values. It warns on untested Node.js, Next.js and next-auth versions, test-user emails not on a reserved test domain, `signIn` and `jwt` callbacks devdoor doesn't run, `NODE_ENV=production` in env files and hosting variables in the shell. It fails on a leftover placeholder adapter and on a route that makes a different session type than the Auth.js config.

### Security

- The door opens only when `NODE_ENV` is `development` or `test`; unset or any other value keeps it shut.
- Each link is bound to its purpose and to the origin it was made for, so a link for one local app can't open another that shares the secret. Links use format v2, and `mintTicket()` requires an `origin`.
- The door also refuses in production, on hosting platforms, without `DEVDOOR_ENABLE=1` or a 32-character secret, on non-local hosts, behind proxies or tunnels, for anything but GET, and after 10 bad links in a minute (one-minute lockout).
- Links are HMAC-SHA256 signed, expire after 60 seconds (300 at most) and work once, including when opened many times at the same moment.
- When the adapter fails, the 500 response and the console line no longer show secret-looking environment values or passwords inside connection URLs.

### Testing and maintenance

- CI runs unit tests, Auth.js contract tests against Auth.js's own session endpoint, end-to-end checks (JWT, database and production) on four Next.js and next-auth pairings, a real-browser test, the one-command setup and a packed-package smoke test in a fresh app.
- A weekly canary lane tries the latest and canary Next.js with the newest next-auth beta and keeps one issue up to date.
- Monthly grouped Dependabot updates, CodeQL (once the repository is public) and monthly scheduled CI.
- A `release` workflow publishes with npm trusted publishing and provenance from a protected environment.
