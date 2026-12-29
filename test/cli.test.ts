import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildUrl, doctor, loadEnv } from "../src/cli-lib";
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
