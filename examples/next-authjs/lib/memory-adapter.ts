import type { Adapter, AdapterSession, AdapterUser } from "next-auth/adapters";

// A tiny in-memory Auth.js adapter so the example runs with no database.
// It lives on globalThis so dev-server reloads keep the same data.
type Store = { users: Map<string, AdapterUser>; sessions: Map<string, AdapterSession> };
const g = globalThis as unknown as { __exampleStore?: Store };
const store: Store = (g.__exampleStore ??= { users: new Map(), sessions: new Map() });

export function memoryAdapter(): Adapter {
  return {
    async createUser(user) {
      const u = { ...user, id: user.id ?? crypto.randomUUID() } as AdapterUser;
      store.users.set(u.id, u);
      return u;
    },
    async getUser(id) {
      return store.users.get(id) ?? null;
    },
    async getUserByEmail(email) {
      return [...store.users.values()].find((u) => u.email === email) ?? null;
    },
    async getUserByAccount() {
      return null;
    },
    async updateUser(user) {
      const u = { ...store.users.get(user.id)!, ...user } as AdapterUser;
      store.users.set(u.id, u);
      return u;
    },
    async linkAccount() {},
    async createSession(session) {
      store.sessions.set(session.sessionToken, session);
      return session;
    },
    async getSessionAndUser(sessionToken) {
      const session = store.sessions.get(sessionToken);
      if (!session) return null;
      const user = store.users.get(session.userId);
      return user ? { session, user } : null;
    },
    async updateSession(session) {
      const s = { ...store.sessions.get(session.sessionToken)!, ...session } as AdapterSession;
      store.sessions.set(s.sessionToken, s);
      return s;
    },
    async deleteSession(sessionToken) {
      store.sessions.delete(sessionToken);
    },
  };
}
