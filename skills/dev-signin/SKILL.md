---
name: dev-signin
description: Sign in to the user's own web app on localhost as a test user, without typing a password, so you can test signed-in pages in a browser. Use when a page you need to check sits behind a login wall in local development, when you would otherwise ask the user to sign in for you, or when setting up a dev-only sign-in for agents in a JavaScript app (Next.js, Auth.js, NextAuth, Supabase, custom sessions), Laravel, Better Auth or Clerk.
---

# Dev sign-in for coding agents

You often need to check pages that only signed-in users see. Never type a password, a one-time code or a test account's credentials into a login form, and never ask the user to paste them to you. Use a dev-only sign-in door instead: the app creates a real session for a named test user ("persona") and you open a one-time link.

This is for the user's own app in local development only. Never set it up for a staging or production host, and never commit secrets.

## 1. Find out what the project already has

Check in this order and stop at the first match:

1. **devdoor already set up:** `devdoor` in package.json and a route that calls `createDoor`. Go to step 3.
2. **Laravel:** use an existing package rather than building one: `alexeyplodenko/laravel-agent-auth` (signed URLs from `php artisan agent:url`) or `spatie/laravel-login-link`. Follow its README.
3. **Better Auth:** `better-auth-devtools` gives a dev panel and a Playwright `signInAs` helper. Use it.
4. **Clerk:** use Clerk's Agent Tasks or testing tokens from Clerk's testing docs.
5. **Auth.js / NextAuth v5, or the app's own session code:** set up devdoor (step 2).
6. **Anything else** (Supabase, Lucia, Rails, Django, Go): tell the user devdoor has no adapter yet and offer to write a `custom()` adapter (step 2) using the auth library's own session functions. Never write session cookies by hand from guessed formats.

Installing a package is the user's decision. Name it and ask before you install.

## 2. Set up devdoor (JavaScript or TypeScript apps)

If devdoor isn't on npm yet, install it from the git repository the user points you to.

```bash
npm install -D devdoor
npx devdoor init
```

For a Next.js App Router app on Auth.js, `init` adds everything: the secret and `DEVDOOR_ENABLE=1` in `.env.local`, the `.gitignore` lines, `devdoor.config.ts` with test users, and the route at `app/devdoor/enter/route.ts`. It never overwrites existing files. Read what it prints:

- If it says the app uses database sessions, finish the TODO in the route by passing the same adapter the app gives `NextAuth({ adapter })`.
- Change the test users' emails to users the app's seed data creates, if it has any.
- If it says it skipped the route, mount `createDoor()` yourself at a path that doesn't start with an underscore (Next.js never routes those). See the package README.

For the app's own session code, use `custom()` from `devdoor/custom` and call the app's existing "create session" function inside it.

Run `npx devdoor doctor` and fix every line starting with `error:`. Mention any `warning:` lines to the user rather than changing their auth config yourself.

## 3. Sign in

With the dev server running:

```bash
npx devdoor url --as admin --to /dashboard
```

Open the printed link in your browser tool. It works once and expires after 60 seconds, so get a new one each time. For tools that load a saved session (such as Playwright MCP's `--storage-state`):

```bash
npx devdoor state --as admin       # writes .devdoor/admin.json, which is gitignored
```

## 4. Keep the session healthy

- Check signed-out behaviour in a separate browser context or a private window. Never clear cookies in the context that holds the signed-in session.
- To switch users, get a new link for the other persona.
- A 404 from the door means a guard refused it. The dev server's console prints the reason and the fix (lines starting with `[devdoor]`); read it first. Otherwise check in this order: the dev server runs in development mode (`next dev`), the link was made with `--base` set to the address you're opening, `DEVDOOR_ENABLE=1` is in `.env.local`, the host is localhost, the link is fresh and unused, and the persona exists. Don't try to get around a guard.

- A 500 from the door means the ticket was fine but the session couldn't be made, often because `AUTH_SECRET` is missing. The response says why.
- If a page expects data the app adds at sign-in, such as a role, and it's missing, the app's Auth.js `signIn` or first-sign-in `jwt` callback didn't run, because devdoor makes the session directly. Add that data to the persona's token with the adapter's `token` option; see the devdoor README.
- Don't open the link through a tunnel such as ngrok, or from another device: the door refuses requests that come through a proxy or from another address.

## Never

- Never type a password or a one-time code, even for a test account.
- Never enable the door on a deployed, staging or shared host, or add `DEVDOOR_ENABLE` to a committed env file.
- Never paste a door link, a ticket or a storage-state file into chat, a commit, an issue or a pull request.
