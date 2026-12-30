import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildUrl, doctor, isTestedVersion, loadEnv } from "../src/cli-lib";
import { verifyTicket } from "../src/ticket";

const SECRET = "c".repeat(40);

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "devdoor-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

describe("buildUrl", () => {
  it("builds a link with a valid ticket", () => {
    const url = new URL(buildUrl({ persona: "admin", to: "/dashboard", secret: SECRET }));
    expect(url.origin).toBe("http://localhost:3000");
    expect(url.pathname).toBe("/devdoor/enter");
    const r = verifyTicket(url.searchParams.get("t")!, SECRET);
    expect(r.ok && r.payload.to).toBe("/dashboard");
  });

  it("refuses odd persona names", () => {
    expect(() => buildUrl({ persona: "a b", secret: SECRET })).toThrow();
  });
});

describe("loadEnv", () => {
  it("prefers the environment, then .env.local, then .env", () => {
    const dir = project({ ".env": "DEVDOOR_SECRET=from-env\nOTHER=1\n", ".env.local": "DEVDOOR_SECRET=\"from-local\"\n" });
    expect(loadEnv(dir, {}).DEVDOOR_SECRET).toBe("from-local");
    expect(loadEnv(dir, { DEVDOOR_SECRET: "from-process" }).DEVDOOR_SECRET).toBe("from-process");
    expect(loadEnv(dir, {}).OTHER).toBeUndefined();
  });
});

describe("doctor", () => {
  it("passes a clean setup", () => {
    const dir = project({ ".env.local": `DEVDOOR_SECRET=${SECRET}\nDEVDOOR_ENABLE=1\n`, ".gitignore": ".env*.local\n.devdoor/\n" });
    expect(doctor(dir).problems).toEqual([]);
  });

  it("flags secrets in committed env files and missing gitignore lines", () => {
    const dir = project({ ".env": `DEVDOOR_SECRET=${SECRET}\n`, ".gitignore": "node_modules\n" });
    const { problems } = doctor(dir);
    expect(problems.some((p) => p.startsWith(".env sets"))).toBe(true);
    expect(problems.some((p) => p.includes(".env.local"))).toBe(true);
    expect(problems.some((p) => p.includes(".devdoor/"))).toBe(true);
  });
});

describe("doctor, Next.js + Auth.js checks", () => {
  const AUTH_SECRET = "auth-secret-value-".padEnd(44, "z");
  function nextApp(files: Record<string, string>, versions = { next: "16.5.3", "next-auth": "5.0.0-beta.32" }): string {
    const dir = mkdtempSync(join(tmpdir(), "devdoor-doctor-"));
    const all: Record<string, string> = {
      "package.json": JSON.stringify({ scripts: { dev: "next dev -H localhost" }, dependencies: { next: versions.next, "next-auth": versions["next-auth"] } }),
      ".env.local": `DEVDOOR_SECRET=${SECRET}\nDEVDOOR_ENABLE=1\nAUTH_SECRET=${AUTH_SECRET}\n`,
      ".gitignore": ".env*.local\n.devdoor/\n",
      "auth.ts": 'export const { auth } = NextAuth({ providers: [], session: { strategy: "jwt" } });\n',
      "app/devdoor/enter/route.ts": 'authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode })\n',
      "devdoor.config.ts": 'export const personas = { admin: { email: "admin@devdoor.test" } };\n',
      [`node_modules/next/package.json`]: JSON.stringify({ version: versions.next }),
      [`node_modules/next-auth/package.json`]: JSON.stringify({ version: versions["next-auth"] }),
      ...files,
    };
    for (const [name, content] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    return dir;
  }

  it("is quiet on a tested, matching setup apart from the strategy line", () => {
    const { problems, notes } = doctor(nextApp({}));
    expect(problems).toEqual([]);
    expect(notes).toEqual(["Auth.js session strategy: jwt (read from auth.ts)."]);
  });

  it("warns, but doesn't fail, on untested versions", () => {
    const { problems, notes } = doctor(nextApp({}, { next: "17.0.0", "next-auth": "5.0.0-beta.40" }));
    expect(problems).toEqual([]);
    expect(notes.filter((n) => n.includes("outside the versions devdoor is tested with"))).toHaveLength(2);
    expect(notes.join(" ")).toContain("isn't a security problem");
  });

  it("knows the tested ranges", () => {
    expect(isTestedVersion("next", "15.5.31")).toBe(true);
    expect(isTestedVersion("next", "16.0.0")).toBe(true);
    expect(isTestedVersion("next", "15.4.9")).toBe(false);
    expect(isTestedVersion("next", "16.6.0-canary.1")).toBe(false);
    expect(isTestedVersion("next-auth", "5.0.0-beta.25")).toBe(true);
    expect(isTestedVersion("next-auth", "5.0.0-beta.24")).toBe(false);
    expect(isTestedVersion("next-auth", "4.24.15")).toBe(false);
    expect(isTestedVersion("node", "20.0.0")).toBe(true);
    expect(isTestedVersion("node", "18.20.0")).toBe(false);
  });

  it("fails on the placeholder adapter and on a strategy mismatch", () => {
    const placeholder = doctor(nextApp({
      "auth.ts": 'NextAuth({ adapter: db, session: { strategy: "database" } })\n',
      "app/devdoor/enter/route.ts": 'authjs({ strategy: "database", adapter: { getUserByEmail() { throw new Error("devdoor: pass your Auth.js adapter in this file (see the TODO above).") } } })\n',
    }));
    expect(placeholder.problems.some((p) => p.includes("placeholder adapter"))).toBe(true);
    const mismatch = doctor(nextApp({ "auth.ts": 'NextAuth({ adapter: db, session: { strategy: "database" } })\n' }));
    expect(mismatch.problems.some((p) => p.includes("database sessions, but the door route makes jwt"))).toBe(true);
  });

  it("warns about real-looking test users, callbacks, production env and hosting", () => {
    const old = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      const { notes } = doctor(nextApp({
        "devdoor.config.ts": 'export const personas = { a: { email: "jane@gmail.com" }, b: { email: "b@devdoor.test" }, c: { email: "c@example.com" } };\n',
        "auth.ts": 'NextAuth({ session: { strategy: "jwt" }, callbacks: { signIn() { return true }, jwt({ token, user }) { return token } } })\n',
        ".env": "NODE_ENV=production\n",
      }));
      const all = notes.join("\n");
      expect(all).toContain("jane@gmail.com");
      expect(all).not.toContain("b@devdoor.test");
      expect(all).not.toContain("c@example.com");
      expect(all).toContain("signIn callback");
      expect(all).toContain("jwt callback");
      expect(all).toContain("NODE_ENV=production");
      expect(all).toContain("VERCEL");
    } finally {
      if (old === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = old;
    }
  });

  it("doesn't warn about the jwt callback when the route passes token", () => {
    const { notes } = doctor(nextApp({
      "auth.ts": 'NextAuth({ session: { strategy: "jwt" }, callbacks: { jwt({ token }) { return token } } })\n',
      "app/devdoor/enter/route.ts": 'authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode, token: (p) => ({ sub: p.email }) })\n',
    }));
    expect(notes.join("\n")).not.toContain("jwt callback");
  });

  it("never prints secret values", () => {
    const dir = nextApp({ ".env": `DEVDOOR_SECRET=${SECRET}\nAUTH_SECRET=${AUTH_SECRET}\n` }, { next: "14.0.0", "next-auth": "4.0.0" });
    const { problems, notes } = doctor(dir);
    const out = [...problems, ...notes].join("\n");
    expect(problems.length).toBeGreaterThan(0);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain(AUTH_SECRET);
  });
});
