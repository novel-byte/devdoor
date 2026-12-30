import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDoor, isSafeRedirect, mintTicket } from "../src/index";
import { custom } from "../src/custom";

const ORIGIN = "http://localhost:3000";

const SECRET = "d".repeat(40);
const personas = { admin: { email: "admin@devdoor.test", name: "Admin" } };

function makeDoor(onRefuse?: (r: string) => void) {
  const createSession = vi.fn(async () => ({ cookies: [{ name: "sid", value: "abc", httpOnly: true }] }));
  const door = createDoor({ personas, adapter: custom(createSession), onRefuse });
  return { door, createSession };
}

function req(ticket: string | null, host = "localhost:3000", method = "GET") {
  const url = new URL(`http://${host}/devdoor/enter`);
  if (ticket !== null) url.searchParams.set("t", ticket);
  return new Request(url, { method, headers: { host } });
}

function withHeaders(r: Request, extra: Record<string, string>): Request {
  const headers = new Headers(r.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Request(r.url, { method: r.method, headers });
}

let saved: NodeJS.ProcessEnv;
beforeEach(() => {
  saved = { ...process.env };
  process.env.NODE_ENV = "development";
  process.env.DEVDOOR_ENABLE = "1";
  process.env.DEVDOOR_SECRET = SECRET;
});
afterEach(() => {
  process.env = saved;
});

describe("the door", () => {
  it("signs a persona in and redirects", async () => {
    const { door, createSession } = makeDoor();
    const res = await door(req(mintTicket({ origin: ORIGIN, persona: "admin", to: "/dashboard" }, SECRET)));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/dashboard");
    expect(res.headers.get("set-cookie")).toContain("sid=abc");
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(createSession).toHaveBeenCalledOnce();
  });

  const refusals: Array<[string, () => void, () => Request]> = [
    ["production", () => (process.env.NODE_ENV = "production"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["not-enabled", () => delete process.env.DEVDOOR_ENABLE, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["not-enabled", () => (process.env.DEVDOOR_ENABLE = "true"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["no-secret", () => (process.env.DEVDOOR_SECRET = "short"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["host", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET), "192.168.1.20:3000")],
    ["host", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET), "example.com")],
    ["method", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET), "localhost:3000", "POST")],
    ["ticket-missing", () => {}, () => req(null)],
    ["ticket-invalid", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, "e".repeat(40)))],
    ["ticket-expired", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin", now: Date.now() - 120_000 }, SECRET))],
    ["persona", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "root" }, SECRET))],
    ["persona", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "__proto__" }, SECRET))],
    ["redirect", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin", to: "//evil.example" }, SECRET))],
    ["redirect", () => {}, () => req(mintTicket({ origin: ORIGIN, persona: "admin", to: "https://evil.example" }, SECRET))],
    ["environment", () => delete process.env.NODE_ENV, () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["environment", () => (process.env.NODE_ENV = "staging"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["origin", () => {}, () => req(mintTicket({ origin: "http://localhost:4000", persona: "admin" }, SECRET))],
    ["origin", () => {}, () => req(mintTicket({ origin: "https://localhost:3000", persona: "admin" }, SECRET))],
    ["hosted", () => (process.env.VERCEL = "1"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["hosted", () => (process.env.RENDER = "true"), () => req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET))],
    ["forwarded", () => {}, () => withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { "x-forwarded-for": "192.168.1.20" })],
    ["forwarded", () => {}, () => withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { "x-forwarded-for": "203.0.113.9, 127.0.0.1" })],
    ["forwarded", () => {}, () => withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { "x-forwarded-host": "abc.ngrok.app" })],
    ["forwarded", () => {}, () => withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { forwarded: "for=203.0.113.9" })],
    ["forwarded", () => {}, () => withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { "cf-connecting-ip": "203.0.113.9" })],
  ];

  for (const [reason, setup, build] of refusals) {
    it(`answers a plain 404 for ${reason}`, async () => {
      const seen: string[] = [];
      const { door, createSession } = makeDoor((r) => seen.push(r));
      setup();
      const res = await door(build());
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not Found");
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(seen).toEqual([reason]);
      expect(createSession).not.toHaveBeenCalled();
    });
  }

  it("lets a ticket be used only once", async () => {
    const seen: string[] = [];
    const { door } = makeDoor((r) => seen.push(r));
    const t = mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET);
    expect((await door(req(t))).status).toBe(303);
    expect((await door(req(t))).status).toBe(404);
    expect(seen).toEqual(["ticket-used"]);
  });

  it("accepts the loopback x-forwarded-for that Next.js dev adds", async () => {
    const { door } = makeDoor();
    const r = withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), {
      "x-forwarded-for": "127.0.0.1",
      "x-forwarded-host": "localhost:3000",
      "x-forwarded-proto": "http",
    });
    expect((await door(r)).status).toBe(303);
    const v6 = withHeaders(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)), { "x-forwarded-for": "::1" });
    expect((await door(v6)).status).toBe(303);
  });

  it("explains refusals on the server console in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const door = createDoor({ personas, adapter: custom(async () => ({ cookies: [] })) });
    delete process.env.DEVDOOR_ENABLE;
    await door(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("DEVDOOR_ENABLE=1"));
    warn.mockRestore();
  });

  it("says nothing on the console in production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const door = createDoor({ personas, adapter: custom(async () => ({ cookies: [] })) });
    process.env.NODE_ENV = "production";
    await door(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("turns an adapter error into a clear 500 for the developer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const door = createDoor({
      personas,
      adapter: custom(async () => {
        throw new Error("AUTH_SECRET is missing");
      }),
    });
    const res = await door(req(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("AUTH_SECRET is missing");
    expect(res.headers.get("set-cookie")).toBeNull();
    error.mockRestore();
  });

  it("answers on 127.0.0.1 and *.localhost", async () => {
    const { door } = makeDoor();
    expect((await door(req(mintTicket({ origin: "http://127.0.0.1:3000", persona: "admin" }, SECRET), "127.0.0.1:3000"))).status).toBe(303);
    expect((await door(req(mintTicket({ origin: "http://app.localhost:3000", persona: "admin" }, SECRET), "app.localhost:3000"))).status).toBe(303);
    expect((await door(req(mintTicket({ origin: "http://[::1]:3000", persona: "admin" }, SECRET), "[::1]:3000"))).status).toBe(303);
  });

  it("refuses a spoofed Host header that disagrees with the URL", async () => {
    const { door } = makeDoor();
    const url = new URL("http://localhost:3000/devdoor/enter");
    url.searchParams.set("t", mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET));
    const res = await door(new Request(url, { headers: { host: "attacker.example" } }));
    expect(res.status).toBe(404);
  });
});

describe("redirect checks", () => {
  it("accepts same-site paths only", () => {
    expect(isSafeRedirect("/")).toBe(true);
    expect(isSafeRedirect("/a/b?c=1")).toBe(true);
    for (const bad of ["", "dashboard", "//x.com", "/\\x.com", "https://x.com", "/a\nb"]) expect(isSafeRedirect(bad)).toBe(false);
  });
});
