// Security regression tests: single use under concurrency, secret leakage,
// IPv6 and IPv4 address handling. The throttle's boundaries are in
// throttle.test.ts, because that file is allowed to lock the shared throttle.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDoor, mintTicket, refusalHint } from "../src/index";
import { custom } from "../src/custom";
import { redactSecrets } from "../src/redact";
import type { RefuseReason } from "../src/types";

const SECRET = "s".repeat(24) + "SECRETVALUE12345";
const AUTH_SECRET = "auth-secret-should-never-leak-0123456789";
const personas = { admin: { email: "admin@devdoor.test" } };
const ticket = (persona = "admin", secret = SECRET, origin = "http://localhost:3000") => mintTicket({ origin, persona, to: "/dashboard" }, secret);

function req(t: string, host = "localhost:3000", headers: Record<string, string> = {}) {
  return new Request(`http://${host}/devdoor/enter?t=${t}`, { headers: { host, ...headers } });
}

let saved: NodeJS.ProcessEnv;
beforeEach(() => {
  saved = { ...process.env };
  process.env.NODE_ENV = "development";
  process.env.DEVDOOR_ENABLE = "1";
  process.env.DEVDOOR_SECRET = SECRET;
  process.env.AUTH_SECRET = AUTH_SECRET;
  // Each test starts with an open door: reused links count as bad links, so the
  // concurrency test locks the shared throttle on purpose.
  delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("devdoor.throttle")];
});
afterEach(() => {
  process.env = saved;
  vi.restoreAllMocks();
});

describe("single use under concurrency", () => {
  it("lets exactly one of 25 simultaneous redemptions through, with a slow adapter", async () => {
    const createSession = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { cookies: [{ name: "sid", value: "x" }] };
    });
    const door = createDoor({ personas, adapter: custom(createSession), onRefuse: () => {} });
    const t = ticket();
    const results = await Promise.all(Array.from({ length: 25 }, () => door(req(t))));
    expect(results.filter((r) => r.status === 303)).toHaveLength(1);
    expect(results.filter((r) => r.status === 404)).toHaveLength(24);
    expect(createSession).toHaveBeenCalledTimes(1);
    // 24 replays of one link count as bad links, so the door locks itself.
    const fresh = await door(req(ticket()));
    expect(fresh.status).toBe(404);
  });

  it("shares the used-link record between two doors in the same process", async () => {
    const adapter = custom(async () => ({ cookies: [{ name: "sid", value: "x" }] }));
    const a = createDoor({ personas, adapter, onRefuse: () => {} });
    const b = createDoor({ personas, adapter, onRefuse: () => {} });
    const t = ticket();
    const [ra, rb] = await Promise.all([a(req(t)), b(req(t))]);
    expect([ra.status, rb.status].sort()).toEqual([303, 404]);
  });
});

describe("secret leakage", () => {
  it("keeps secrets and connection passwords out of a 500 and the console", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const door = createDoor({
      personas,
      adapter: custom(async () => {
        throw new Error(`connect failed for postgres://app:hunter2pass@db.local/app using ${AUTH_SECRET} and ${SECRET}`);
      }),
    });
    const res = await door(req(ticket()));
    expect(res.status).toBe(500);
    const body = await res.text();
    const logged = error.mock.calls.flat().join(" ");
    for (const out of [body, logged]) {
      expect(out).toContain("connect failed");
      expect(out).not.toContain("hunter2pass");
      expect(out).not.toContain(AUTH_SECRET);
      expect(out).not.toContain(SECRET);
    }
  });

  it("never puts the secret or the link in refusal hints", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const door = createDoor({ personas, adapter: custom(async () => ({ cookies: [] })) });
    const used = ticket();
    await door(req(used));
    await door(req(used)); // ticket-used
    await door(req(ticket("nobody"))); // persona
    await door(req(ticket(), "192.168.1.20:3000")); // host
    await door(req(ticket(), "localhost:3000", { "x-forwarded-for": "203.0.113.9" })); // forwarded
    const logged = warn.mock.calls.flat().join("\n");
    expect(logged).toContain("[devdoor]");
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(AUTH_SECRET);
    expect(logged).not.toContain(used);
    expect(logged).not.toContain("v2.");
  });

  it("has hints that mention no secret for every refusal reason", () => {
    const reasons: RefuseReason[] = [
      "production", "environment", "origin", "hosted", "not-enabled", "no-secret", "host", "forwarded", "locked", "method",
      "ticket-missing", "ticket-invalid", "ticket-expired", "ticket-used", "persona", "redirect",
    ];
    for (const r of reasons) {
      const hint = refusalHint(r);
      expect(hint).toContain(r);
      expect(hint).not.toContain(SECRET);
      expect(hint).not.toContain(AUTH_SECRET);
    }
  });

  it("sends no secret or ticket in the success response", async () => {
    const door = createDoor({ personas, adapter: custom(async () => ({ cookies: [{ name: "sid", value: "opaque" }] })) });
    const t = ticket();
    const res = await door(req(t));
    expect(res.status).toBe(303);
    const all = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(t);
    expect(res.headers.get("location")).toBe("http://localhost:3000/dashboard");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("redacts secret-looking env values and URL passwords, and leaves the rest", () => {
    const env = { DB_PASSWORD: "p@ssw0rd-value", API_KEY: "key-1234567890", PORT: "3000000000", SHORT_TOKEN: "abc" };
    const out = redactSecrets("p@ssw0rd-value key-1234567890 3000000000 abc redis://u:pw-secret@h:6379", env);
    expect(out).toBe("[redacted] [redacted] 3000000000 abc redis://u:[redacted]@h:6379");
  });
});

describe("IPv4 and IPv6 addresses", () => {
  const door = () => createDoor({ personas, adapter: custom(async () => ({ cookies: [] })), onRefuse: () => {} });

  it("answers on IPv6 loopback", async () => {
    expect((await door()(req(ticket("admin", SECRET, "http://[::1]:3000"), "[::1]:3000"))).status).toBe(303);
  });

  it("accepts loopback callers in x-forwarded-for, in IPv4, IPv6 and IPv4-mapped forms", async () => {
    for (const xff of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "127.0.0.1, ::1"]) {
      expect((await door()(req(ticket(), "localhost:3000", { "x-forwarded-for": xff }))).status, xff).toBe(303);
    }
  });

  it("refuses LAN, link-local, documentation and mapped addresses", async () => {
    for (const xff of ["192.168.1.20", "10.0.0.5", "fe80::1", "2001:db8::1", "::ffff:192.168.1.20", "127.0.0.1, 203.0.113.9"]) {
      expect((await door()(req(ticket(), "localhost:3000", { "x-forwarded-for": xff }))).status, xff).toBe(404);
    }
    for (const host of ["[fe80::1]:3000", "[2001:db8::1]:3000", "192.168.1.20:3000", "0.0.0.0:3000"]) {
      expect((await door()(req(ticket(), host))).status, host).toBe(404);
    }
  });
});
