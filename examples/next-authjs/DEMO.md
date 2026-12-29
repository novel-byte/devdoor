# Before and after: an agent checks a signed-in page

This is a real run against this example app, recorded on Dec 30, 2026. The task given to the agent:

> Open /account and tell me whether the order total is right.

`/account` is a mock page that only signed-in users can see. It has one planted bug: prices are stored as strings, so the total is glued together instead of added up. The app signs people in with GitHub only, so there's no password form to fill in.

## Before: no devdoor

```text
GET /account                      -> 307, redirected to /
GET /                             -> "Welcome. Sign in with GitHub to see your dashboard."
GET /api/auth/signin              -> one button: "Sign in with GitHub"
```

The agent stops here. Signing in would mean a real GitHub account, its password and maybe a two-factor code, which agents won't type. It can only ask you to sign in for it, and the bug stays unseen.

## After: with devdoor

```bash
npx devdoor url --as member --to /account
# http://localhost:3000/devdoor/enter?t=v1.…   (one-time ticket, 60 seconds)
```

```text
GET /devdoor/enter?t=…            -> 303, session cookie set, redirected to /account
GET /account                      -> the signed-in page:

  Your account
  Signed in as member@devdoor.test
  Order A-1042
  Notebook: ETB 1200
  Shipping: ETB 80
  Total: ETB 120080

GET /devdoor/enter?t=… (again)    -> 404, the link works only once
```

The agent can now answer: the total should be ETB 1,280, but the page shows ETB 120080, because `"1200" + "80"` joins two strings. The fix is to add numbers, for example `Number(subtotal) + Number(shipping)`, in `app/account/page.tsx`.

## What changed

| | Before | After |
| --- | --- | --- |
| Reached the signed-in page | No | Yes |
| Asked you to sign in | Yes | No |
| Found the bug | No | Yes |
| Password typed by the agent | None | None |

## Try it yourself

```bash
cd examples/next-authjs
npm install
npx devdoor init        # first time only; also add AUTH_SECRET to .env.local
npm run dev
npx devdoor url --as member --to /account
```

Then give your coding agent the same task, with and without the `dev-signin` skill in `.claude/skills/`, and compare.
