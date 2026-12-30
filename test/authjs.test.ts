import { describe, expect, it } from "vitest";
import { encode, decode } from "@auth/core/jwt";
import { authjs } from "../src/authjs";

const AUTH_SECRET = "a".repeat(40);
const profile = { email: "admin@devdoor.test", name: "Admin" };

describe("Auth.js adapter, JWT strategy", () => {
  it("makes a cookie Auth.js itself can decode", async () => {
    const adapter = authjs({ strategy: "jwt", secret: AUTH_SECRET, encode });
    const { cookies } = await adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/devdoor/enter") });
    expect(cookies).toHaveLength(1);
    const [c] = cookies;
    expect(c.name).toBe("authjs.session-token");
    expect(c.secure).toBe(false);
    const token = await decode({ token: c.value, secret: AUTH_SECRET, salt: c.name });
    expect(token?.email).toBe("admin@devdoor.test");
    expect(token?.sub).toBe("admin@devdoor.test");
  });

  it("uses the __Secure- cookie over https", async () => {
    const adapter = authjs({ strategy: "jwt", secret: AUTH_SECRET, encode });
    const { cookies } = await adapter.createSession({ persona: "admin", profile, request: new Request("https://app.localhost/devdoor/enter") });
    expect(cookies[0].name).toBe("__Secure-authjs.session-token");
    expect(cookies[0].secure).toBe(true);
    const token = await decode({ token: cookies[0].value, secret: AUTH_SECRET, salt: cookies[0].name });
    expect(token?.email).toBe("admin@devdoor.test");
  });
});

describe("Auth.js adapter, database strategy", () => {
  function fakeDb() {
    const users = new Map<string, { id: string; email: string }>();
    const sessions: Array<{ sessionToken: string; userId: string; expires: Date }> = [];
    return {
      users,
      sessions,
      adapter: {
        getUserByEmail: async (email: string) => [...users.values()].find((u) => u.email === email) ?? null,
        createUser: async (u: { id: string; email: string }) => (users.set(u.id, u), u),
        createSession: async (s: { sessionToken: string; userId: string; expires: Date }) => (sessions.push(s), s),
      },
    };
  }

  it("creates the user and a session row", async () => {
    const db = fakeDb();
    const adapter = authjs({ strategy: "database", adapter: db.adapter });
    const { cookies } = await adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/x") });
    expect(db.users.size).toBe(1);
    expect(db.sessions).toHaveLength(1);
    expect(cookies[0].value).toBe(db.sessions[0].sessionToken);
    expect(db.sessions[0].expires.getTime()).toBeGreaterThan(Date.now());
  });

  it("reuses an existing user", async () => {
    const db = fakeDb();
    db.users.set("u1", { id: "u1", email: profile.email });
    const adapter = authjs({ strategy: "database", adapter: db.adapter });
    await adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/x") });
    expect(db.users.size).toBe(1);
    expect(db.sessions[0].userId).toBe("u1");
  });

  it("refuses to create users when told not to", async () => {
    const db = fakeDb();
    const adapter = authjs({ strategy: "database", adapter: db.adapter, createMissingUsers: false });
    await expect(adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/x") })).rejects.toThrow(/no user/);
  });
});

describe("Auth.js adapter, expiry and errors", () => {
  it("uses a persona's own maxAge for the cookie and the token", async () => {
    const adapter = authjs({ strategy: "jwt", secret: AUTH_SECRET, encode });
    const { cookies } = await adapter.createSession({
      persona: "brief",
      profile: { email: "brief@devdoor.test", maxAge: 5 },
      request: new Request("http://localhost:3000/x"),
    });
    expect(cookies[0].maxAge).toBe(5);
    const token = await decode({ token: cookies[0].value, secret: AUTH_SECRET, salt: cookies[0].name });
    const exp = token?.exp as number;
    expect(exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(5);
  });

  it("gives a clear error when AUTH_SECRET is missing", async () => {
    const adapter = authjs({ strategy: "jwt", secret: undefined as unknown as string, encode });
    await expect(
      adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/x") }),
    ).rejects.toThrow(/AUTH_SECRET is missing/);
  });

  it("gives a clear error when the database adapter is missing", async () => {
    const adapter = authjs({ strategy: "database", adapter: undefined as never });
    await expect(
      adapter.createSession({ persona: "admin", profile, request: new Request("http://localhost:3000/x") }),
    ).rejects.toThrow(/same Auth.js adapter/);
  });
});

