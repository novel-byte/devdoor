import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detect, importPath, scaffold } from "../src/scaffold";

function app(files: Record<string, string>, dirs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "devdoor-scaffold-"));
  for (const d of dirs) mkdirSync(join(dir, d), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

const nextAuthPkg = JSON.stringify({ dependencies: { next: "16.5.3", "next-auth": "5.0.0-beta.32" } });

describe("scaffold", () => {
  it("adds the route and config to a Next.js + Auth.js app", () => {
    const dir = app({ "package.json": nextAuthPkg, "auth.ts": "export const x = NextAuth({ providers: [] })", ".env.local": "AUTH_SECRET=x\n" }, ["app"]);
    const r = scaffold(dir);
    expect(r.created).toEqual(["devdoor.config.ts", "app/devdoor/enter/route.ts"]);
    const route = readFileSync(join(dir, "app/devdoor/enter/route.ts"), "utf8");
    expect(route).toContain('from "../../../devdoor.config"');
    expect(route).toContain('strategy: "jwt"');
    expect(route).toContain('from "next-auth/jwt"');
    expect(r.notes.some((n) => n.includes("AUTH_SECRET"))).toBe(false);
  });

  it("follows a src/ layout", () => {
    const dir = app({ "package.json": nextAuthPkg }, ["src/app"]);
    const r = scaffold(dir);
    expect(r.created).toEqual(["src/devdoor.config.ts", "src/app/devdoor/enter/route.ts"]);
    expect(readFileSync(join(dir, "src/app/devdoor/enter/route.ts"), "utf8")).toContain('from "../../../devdoor.config"');
    expect(r.notes.some((n) => n.includes("AUTH_SECRET"))).toBe(true);
  });

  it("writes the database variant with a TODO when Auth.js uses database sessions", () => {
    const dir = app({ "package.json": nextAuthPkg, "auth.ts": 'NextAuth({ adapter: PrismaAdapter(p), session: { strategy: "database" } })' }, ["app"]);
    const r = scaffold(dir);
    const route = readFileSync(join(dir, "app/devdoor/enter/route.ts"), "utf8");
    expect(route).toContain('strategy: "database"');
    expect(route).toContain("TODO");
    expect(r.notes.some((n) => n.includes("database sessions"))).toBe(true);
  });

  it("never overwrites existing files", () => {
    const dir = app({ "package.json": nextAuthPkg, "devdoor.config.ts": "// mine\n", "app/devdoor/enter/route.ts": "// mine\n" }, ["app"]);
    const r = scaffold(dir);
    expect(r.created).toEqual([]);
    expect(r.kept).toEqual(["devdoor.config.ts", "app/devdoor/enter/route.ts"]);
    expect(readFileSync(join(dir, "devdoor.config.ts"), "utf8")).toBe("// mine\n");
  });

  it("skips apps it can't set up, and says why", () => {
    expect(scaffold(app({ "package.json": JSON.stringify({ dependencies: { express: "5" } }) })).skipped).toMatch(/isn't a Next.js app/);
    expect(scaffold(app({ "package.json": JSON.stringify({ dependencies: { next: "16" } }) }, ["app"])).skipped).toMatch(/doesn't use Auth.js/);
    expect(scaffold(app({ "package.json": nextAuthPkg })).skipped).toMatch(/App Router/);
    const dir = app({ "package.json": JSON.stringify({ dependencies: { express: "5" } }) });
    scaffold(dir);
    expect(existsSync(join(dir, "devdoor.config.ts"))).toBe(false);
  });

  it("detects the layout", () => {
    const d = detect(app({ "package.json": nextAuthPkg }, ["src/app"]));
    expect(typeof d !== "string" && d.appDir).toBe("src/app");
  });
});

describe("importPath", () => {
  it("makes relative imports without extensions", () => {
    expect(importPath("app/devdoor/enter/route.ts", "devdoor.config.ts")).toBe("../../../devdoor.config");
    expect(importPath("a/b.ts", "a/c.ts")).toBe("./c");
  });
});
