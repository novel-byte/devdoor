# devdoor

A dev-only sign-in door so coding agents can test the signed-in pages of your own app without typing a password.

```bash
npx devdoor url --as admin --to /dashboard
# http://localhost:3000/devdoor/enter?t=v2.eyJh...  (works once, for 60 seconds)
```

Coding agents won't type passwords, so they get stuck at your login page. With devdoor, the agent opens that link and lands on `/dashboard`, signed in as your `admin` test user, with a real session made by your own auth library. The door only opens in local development; in production it answers 404.

It isn't a sandbox: the agent can do whatever your test user can, so give test users only the access you'd give the agent.

![Terminal recording from the example app: without devdoor the account page redirects to sign-in; with devdoor a one-time link signs in and the page shows a wrong total; the same link then gets a 404.](docs/demo/demo.svg)

A real run against [`examples/next-authjs`](examples/next-authjs), with long tokens shortened. The full write-up is in its [demo](examples/next-authjs/DEMO.md).

## Why

Coding agents refuse to type passwords, even for test accounts on localhost, so they stop the moment they need to check a signed-in page ([anthropics/claude-code#78160](https://github.com/anthropics/claude-code/issues/78160)). devdoor gives them a fresh, one-time signed-in link for each test user whenever they ask, so nobody has to hand-write a dev-login endpoint in every project.

## Quick start (Next.js + Auth.js)

```bash
npm install -D devdoor
npx devdoor init
```

`init` adds the secret to `.env.local`, two test users in `devdoor.config.ts`, and the sign-in route. It never overwrites a file you already have.

1. Edit the test users so their emails match your seed data. Use reserved test addresses such as `admin@devdoor.test`.
2. If you use database sessions, finish the one TODO in the route: pass it your Auth.js adapter.
3. Add the skill for your agent with `npx skills add novel-byte/devdoor`. Or copy `skills/dev-signin` from the package into your agent's skills folder (for Claude Code, `.claude/skills/dev-signin/`), or point your `AGENTS.md` at it.
4. Start your dev server and run `npx devdoor url --as admin --to /dashboard`.

If your app adds data at sign-in, such as a role, see [How the session works](#how-the-session-works). For a full working app, see [`examples/next-authjs`](examples/next-authjs) and its [before-and-after demo](examples/next-authjs/DEMO.md).

## Supported setups

- **Next.js** 15.5 to 16.x, App Router, Node.js runtime
- **Auth.js** `next-auth` 5.0.0-beta.25 to beta.32, with JWT or database sessions
- **Your own session code**, through the `custom()` adapter
- **Node.js** 20 and newer

Not supported: `next-auth` v4, the Pages Router, the Edge runtime and Supabase. [SECURITY.md](SECURITY.md#support-matrix) lists the exact versions tested.

Using Laravel, Better Auth or Clerk? Use their own tools; the [dev-signin skill](skills/dev-signin/SKILL.md) points agents to them.

## Mounting the door yourself

If `init` can't add the route, or you use your own session code, run `npx devdoor init --no-scaffold` and add it by hand:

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

## How the session works

devdoor makes the session directly, so Auth.js's `signIn` callback, the first-sign-in run of your `jwt` callback and sign-in `events` don't run. If your app adds data there, add it to the persona's token instead:

```ts
authjs({
  strategy: "jwt",
  secret: process.env.AUTH_SECRET!,
  encode,
  token: (persona) => ({ sub: persona.id as string, email: persona.email, name: persona.name, role: persona.role }),
});
```

## Security

The door answers 404 unless `NODE_ENV` is `development` or `test`, no hosting platform is detected, `DEVDOOR_ENABLE=1` is set, and the request is local and not through a proxy or tunnel. Links are signed with your `DEVDOOR_SECRET`, work once, expire after 60 seconds, and only work for the address they were made for.

`next dev` listens on your whole network by default, and someone on it can forge the headers that the local checks rely on. They would still need a fresh, unused link. Run `next dev -H localhost` to close this off, and keep `.env.local` and `.devdoor/` out of git.

The [guide](docs/guide.md#security) lists every check and known limit. [SECURITY.md](SECURITY.md) has the threat model and how to report a vulnerability.

## Commands

| Command | What it does |
| --- | --- |
| `devdoor init` | Sets up the secret, `.gitignore`, route and test users |
| `devdoor url --as <persona>` | Prints a one-time sign-in link |
| `devdoor state --as <persona>` | Signs in with Playwright and saves the storage state |
| `devdoor doctor` | Checks your setup, offline |

If a link gives a 404, the dev server's console says why and how to fix it. See [troubleshooting](docs/guide.md#when-somethings-wrong), or run `npx devdoor --help` for all options.

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
