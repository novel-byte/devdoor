// Contract tests: the cookies devdoor makes must be accepted by Auth.js's own
// session handling, not just decodable. Each test asks Auth.js's real
// `/api/auth/session` endpoint (from @auth/core) who is signed in.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Auth, type AuthConfig } from "@auth/core";
import { encode } from "@auth/core/jwt";
import { authjs, type AuthjsDatabaseAdapter } from "../src/authjs";
import type { Persona } from "../src/types";

const AUTH_SECRET = "contract-test-secret-".padEnd(48, "x");
const admin: Persona = { email: "admin@devdoor.test", name: "Admin" };

afterEach(() => vi.useRealTimers());

async function mint(adapter: ReturnType<typeof authjs>, profile: Persona = admin, base = "http://localhost:3000") {
  const { cookies } = await adapter.createSession({ persona: "admin", profile, request: new Request(`${base}/devdoor/enter`) });
  expect(cookies).toHaveLength(1);
  return cookies[0];
}

async function session(cookie: { name: string; value: string }, config: Partial<AuthConfig>, base = "http://localhost:3000") {
  const res = await Auth(new Request(`${base}/api/auth/session`, { headers: { cookie: `${cookie.name}=${cookie.value}` } }), {
    providers: [],
    secret: AUTH_SECRET,
    trustHost: true,
    basePath: "/api/auth",
    logger: { error: (e: unknown) => process.env.DEBUG_AUTH && console.error(e), warn: () => {}, debug: () => {} },
    ...config,
  } as AuthConfig);
  expect(res.status).toBe(200);
  return (await res.json()) as { user?: Record<string, unknown>; expires?: string } | null;
}

describe("Auth.js contract, JWT sessions", () => {
  const jwt = () => authjs({ strategy: "jwt", secret: AUTH_SECRET, encode });

  it("Auth.js reports the persona as signed in", async () => {
    const s = await session(await mint(jwt()), { session: { strategy: "jwt" } });
    expect(s?.user).toMatchObject({ email: "admin@devdoor.test", name: "Admin" });
    expect(typeof s?.expires).toBe("string");
  });

  it("uses the cookie name Auth.js reads on http and on https", async () => {
    const plain = await mint(jwt());
    expect(plain.name).toBe("authjs.session-token");
    const secure = await mint(jwt(), admin, "https://app.localhost");
    expect(secure.name).toBe("__Secure-authjs.session-token");
    const s = await session(secure, { session: { strategy: "jwt" } }, "https://app.localhost");
    expect(s?.user?.email).toBe("admin@devdoor.test");
  });

  it("is rejected by an app with a different AUTH_SECRET", async () => {
    const other = authjs({ strategy: "jwt", secret: "some-other-secret".padEnd(48, "y"), encode });
    expect(await session(await mint(other), { session: { strategy: "jwt" } })).toBeNull();
  });

  it("passes custom claims from the token option to the app's callbacks", async () => {
    const adapter = authjs({
      strategy: "jwt",
      secret: AUTH_SECRET,
      encode,
      token: (p) => ({ sub: "user-1", email: p.email, name: p.name, role: p.role }),
    });
    const callbacks = {
      session: ({ session, token }: { session: { user: Record<string, unknown> }; token: Record<string, unknown> }) => {
        session.user.role = token.role ?? "missing";
        return session;
      },
    };
    const s = await session(await mint(adapter, { ...admin, role: "owner" }), { session: { strategy: "jwt" }, callbacks } as unknown as Partial<AuthConfig>);
    expect(s?.user?.role).toBe("owner");
  });

  it("leaves out claims the app's own jwt callback would add at sign-in (the documented caveat)", async () => {
    // The app's jwt callback adds `role` when a real sign-in happens. Under
    // devdoor that first-sign-in branch never runs, so without the token option
    // the claim is missing. This is why the README tells you to set `token`.
    const callbacks = {
      jwt: ({ token, user }: { token: Record<string, unknown>; user?: unknown }) => (user ? { ...token, role: "owner" } : token),
      session: ({ session, token }: { session: { user: Record<string, unknown> }; token: Record<string, unknown> }) => {
        session.user.role = token.role ?? "missing";
        return session;
      },
    };
    const s = await session(await mint(jwt()), { session: { strategy: "jwt" }, callbacks } as unknown as Partial<AuthConfig>);
    expect(s?.user?.role).toBe("missing");
  });

  it("expires after the persona's maxAge plus Auth.js's 15-second clock tolerance", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2027-01-01T00:00:00Z");
    vi.setSystemTime(start);
    const cookie = await mint(jwt(), { ...admin, maxAge: 60 });
    vi.setSystemTime(new Date(start.getTime() + 70_000)); // past exp, inside the tolerance
    expect((await session(cookie, { session: { strategy: "jwt" } }))?.user?.email).toBe("admin@devdoor.test");
    vi.setSystemTime(new Date(start.getTime() + 76_000)); // past exp + 15 s
    expect(await session(cookie, { session: { strategy: "jwt" } })).toBeNull();
  });
});

describe("Auth.js contract, database sessions", () => {
  type User = { id: string; email: string; name?: string | null; emailVerified: Date | null };
  type Session = { sessionToken: string; userId: string; expires: Date };
  function memoryDb() {
    const users = new Map<string, User>();
    const sessions = new Map<string, Session>();
    const adapter = {
      getUserByEmail: async (email: string) => [...users.values()].find((u) => u.email === email) ?? null,
      getUser: async (id: string) => users.get(id) ?? null,
      createUser: async (u: User) => (users.set(u.id, u), u),
      createSession: async (s: Session) => (sessions.set(s.sessionToken, s), s),
      getSessionAndUser: async (token: string) => {
        const s = sessions.get(token);
        const user = s && users.get(s.userId);
        return s && user ? { session: s, user } : null;
      },
      updateSession: async (s: Partial<Session> & { sessionToken: string }) => {
        const cur = sessions.get(s.sessionToken);
        if (!cur) return null;
        const next = { ...cur, ...s };
        sessions.set(s.sessionToken, next);
        return next;
      },
      deleteSession: async (token: string) => {
        sessions.delete(token);
      },
      // Required by Auth.js's config check; devdoor never calls them.
      getUserByAccount: async () => null,
      updateUser: async (u: Partial<User> & { id: string }) => ({ ...users.get(u.id)!, ...u }),
      linkAccount: async () => undefined,
    };
    return { users, sessions, adapter };
  }

  it("Auth.js finds the session and user that devdoor stored", async () => {
    const db = memoryDb();
    const cookie = await mint(authjs({ strategy: "database", adapter: db.adapter as unknown as AuthjsDatabaseAdapter }));
    const s = await session(cookie, { session: { strategy: "database" }, adapter: db.adapter } as unknown as Partial<AuthConfig>);
    expect(s?.user).toMatchObject({ email: "admin@devdoor.test", name: "Admin" });
    expect(db.users.size).toBe(1);
  });

  it("reuses an existing user with that email instead of creating another", async () => {
    const db = memoryDb();
    db.users.set("existing", { id: "existing", email: "admin@devdoor.test", name: "Admin", emailVerified: null });
    const cookie = await mint(authjs({ strategy: "database", adapter: db.adapter as unknown as AuthjsDatabaseAdapter }));
    expect(db.users.size).toBe(1);
    expect([...db.sessions.values()][0].userId).toBe("existing");
    const s = await session(cookie, { session: { strategy: "database" }, adapter: db.adapter } as unknown as Partial<AuthConfig>);
    expect(s?.user?.email).toBe("admin@devdoor.test");
  });

  it("ends the session at its expiry, and Auth.js deletes it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2027-01-01T00:00:00Z");
    vi.setSystemTime(start);
    const db = memoryDb();
    const cookie = await mint(authjs({ strategy: "database", adapter: db.adapter as unknown as AuthjsDatabaseAdapter }), { ...admin, maxAge: 60 });
    vi.setSystemTime(new Date(start.getTime() + 61_000));
    expect(await session(cookie, { session: { strategy: "database" }, adapter: db.adapter } as unknown as Partial<AuthConfig>)).toBeNull();
    expect(db.sessions.size).toBe(0);
  });

  it("is extended by Auth.js when used after updateAge (rolling sessions)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2027-01-01T00:00:00Z");
    vi.setSystemTime(start);
    const db = memoryDb();
    const cookie = await mint(authjs({ strategy: "database", adapter: db.adapter as unknown as AuthjsDatabaseAdapter }), { ...admin, maxAge: 120 });
    const firstExpiry = [...db.sessions.values()][0].expires.getTime();
    vi.setSystemTime(new Date(start.getTime() + 60_000));
    const config = { session: { strategy: "database", maxAge: 120, updateAge: 30 }, adapter: db.adapter } as unknown as Partial<AuthConfig>;
    expect((await session(cookie, config))?.user?.email).toBe("admin@devdoor.test");
    expect([...db.sessions.values()][0].expires.getTime()).toBeGreaterThan(firstExpiry);
  });
});
