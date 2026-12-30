// End-to-end check over plain HTTP against a running example server.
// BASE_URL=http://localhost:3101 EXPECT=open|closed node --test tests/http.e2e.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const cli = resolve(appDir, "../../dist/cli.js");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const EXPECT = process.env.EXPECT ?? "open";

function doorUrl(persona = "admin", to = "/dashboard") {
  return execFileSync("node", [cli, "url", "--as", persona, "--to", to, "--base", BASE, "--cwd", appDir], { encoding: "utf8" }).trim();
}

function cookieHeader(res) {
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

if (EXPECT === "open") {
  test("dashboard is closed without a session", async () => {
    const res = await fetch(`${BASE}/dashboard`, { redirect: "manual" });
    assert.ok([302, 303, 307, 308].includes(res.status), `expected a redirect, got ${res.status}`);
  });

  test("the door signs admin in and lands on the dashboard", async () => {
    const res = await fetch(doorUrl(), { redirect: "manual" });
    assert.equal(res.status, 303);
    assert.equal(new URL(res.headers.get("location")).pathname, "/dashboard");
    const cookie = cookieHeader(res);
    assert.match(cookie, /authjs\.session-token=/);

    const page = await fetch(`${BASE}/dashboard`, { headers: { cookie }, redirect: "manual" });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Signed in as (<!-- -->)?admin@devdoor\.test/);

    const session = await (await fetch(`${BASE}/api/auth/session`, { headers: { cookie } })).json();
    assert.equal(session?.user?.email, "admin@devdoor.test");
  });

  test("each link works once", async () => {
    const url = doorUrl("member");
    assert.equal((await fetch(url, { redirect: "manual" })).status, 303);
    const again = await fetch(url, { redirect: "manual" });
    assert.equal(again.status, 404);
    assert.equal(again.headers.getSetCookie().length, 0);
  });

  test("the demo page from DEMO.md: closed before, readable after", async () => {
    const before = await fetch(`${BASE}/account`, { redirect: "manual" });
    assert.ok([302, 303, 307, 308].includes(before.status));
    const res = await fetch(doorUrl("member", "/account"), { redirect: "manual" });
    assert.equal(res.status, 303);
    const page = await fetch(`${BASE}/account`, { headers: { cookie: cookieHeader(res) }, redirect: "manual" });
    assert.equal(page.status, 200);
    // The planted bug that the agent should spot once it can see the page.
    assert.match(await page.text(), /Total: \$(<!-- -->)?125/);
  });

  test("a session ends when its maxAge runs out", { skip: process.env.SKIP_EXPIRY === "1" }, async () => {
    // One short session to show it works, and a second one left unused until it expires.
    // (Auth.js extends a database session each time it's used, so the second stays untouched.)
    const used = await fetch(doorUrl("brief"), { redirect: "manual" });
    assert.equal(used.status, 303);
    const fresh = await fetch(`${BASE}/dashboard`, { headers: { cookie: cookieHeader(used) }, redirect: "manual" });
    assert.equal(fresh.status, 200);

    const idle = await fetch(doorUrl("brief"), { redirect: "manual" });
    assert.equal(idle.status, 303);
    // maxAge is 3 seconds; Auth.js accepts JWTs up to 15 seconds past expiry for clock differences.
    await new Promise((r) => setTimeout(r, 19_500));
    const stale = await fetch(`${BASE}/dashboard`, { headers: { cookie: cookieHeader(idle) }, redirect: "manual" });
    assert.ok([302, 303, 307, 308].includes(stale.status), `expected a redirect after expiry, got ${stale.status}`);
  });

  test("a request that came through a proxy or from another address gets a 404", async () => {
    for (const headers of [{ "x-forwarded-for": "203.0.113.9" }, { "x-forwarded-host": "abc.example.app" }]) {
      const res = await fetch(doorUrl(), { headers, redirect: "manual" });
      assert.equal(res.status, 404);
      assert.equal(res.headers.getSetCookie().length, 0);
    }
  });

  test("an unknown persona and a forged ticket get a plain 404", async () => {
    const res = await fetch(doorUrl("root"), { redirect: "manual" });
    assert.equal(res.status, 404);
    const forged = new URL(doorUrl());
    forged.searchParams.set("t", forged.searchParams.get("t").slice(0, -4) + "AAAA");
    assert.equal((await fetch(forged, { redirect: "manual" })).status, 404);
  });

  test("one link opened six times at once signs in exactly once", async () => {
    // Six, not more: each refused replay counts toward the lockout of 10 bad links a minute.
    const url = doorUrl();
    const results = await Promise.all(Array.from({ length: 6 }, () => fetch(url, { redirect: "manual" })));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [303, 404, 404, 404, 404, 404]);
    assert.equal(results.filter((r) => r.headers.getSetCookie().length > 0).length, 1);
  });
} else {
  test("the door stays shut and sets no cookie", async () => {
    const res = await fetch(doorUrl(), { redirect: "manual" });
    assert.equal(res.status, 404);
    assert.equal(res.headers.getSetCookie().length, 0);
  });
}
