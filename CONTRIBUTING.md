# Contributing to devdoor

Thanks for helping. devdoor creates real sessions, so changes are judged first on whether they keep the door shut everywhere except a developer's own machine.

## Before you start

- For a bug, open an issue with the bug report form first, unless the fix is tiny.
- For a new auth library or framework, open a feature request first. devdoor deliberately stays small: a new adapter needs a real integration test in CI and someone willing to maintain it.
- For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## Setup

```bash
npm ci
npm run typecheck
npm test
cd examples/next-authjs && npm ci && ./scripts/e2e.sh   # dev JWT, dev database, production
cd ../.. && ./scripts/pack-smoke.sh                       # what an npm user installs
```

`WITH_BROWSER=1 ./scripts/e2e.sh` adds a real-browser test (needs `npx playwright install chromium`).

## What a pull request needs

- Tests for the behavior you change. A security fix needs a test that fails without it.
- No weaker guard. If a change makes the door open in more situations, say so in the pull request and explain why it's safe.
- No new runtime dependencies without a discussion first. devdoor has none today.
- Public API changes (exports, options, CLI flags or output, ticket format) called out in the pull request and in `CHANGELOG.md` under "Unreleased".
- Docs updated: README, `SECURITY.md` if the threat model changes, and the skill if agents should behave differently.
- No secrets, live links, cookies or storage-state files anywhere, including test fixtures and logs you paste.

Passing tests don't prove a change is secure. Reviewers will ask how each guard still holds.

## Releases

Only maintainers publish, through the release workflow. See [docs/releasing.md](docs/releasing.md).
