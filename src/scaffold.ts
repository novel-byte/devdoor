import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

export interface ScaffoldResult {
  /** Files written, relative to the project folder. */
  created: string[];
  /** Files left alone because they already exist. */
  kept: string[];
  /** Plain-language notes for the person running init. */
  notes: string[];
  /** Why nothing was scaffolded, when nothing was. */
  skipped?: string;
}

interface Detected {
  appDir: string; // "app" or "src/app"
  configDir: string; // "" or "src"
  authFile?: string; // relative path to the Auth.js config, if found
  strategy: "jwt" | "database";
}

function readJson(path: string): Record<string, any> | null {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Looks for a Next.js App Router project that uses Auth.js (next-auth v5). */
export function detect(cwd: string): Detected | string {
  const pkg = readJson(join(cwd, "package.json"));
  if (!pkg) return "No package.json here.";
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  if (!deps.next) return "This isn't a Next.js app, so there's no route to add. Mount createDoor() yourself; see the README.";
  if (!deps["next-auth"]) {
    return "This Next.js app doesn't use Auth.js (next-auth), so the route wasn't added. Use the custom() adapter with your own session code; see the README.";
  }
  const appDir = existsSync(join(cwd, "src", "app")) ? "src/app" : existsSync(join(cwd, "app")) ? "app" : null;
  if (!appDir) return "No app/ or src/app/ folder found. devdoor's route needs the Next.js App Router.";
  const configDir = appDir === "src/app" ? "src" : "";

  const candidates = ["auth.ts", "auth.js", "src/auth.ts", "src/auth.js", "lib/auth.ts", "src/lib/auth.ts"];
  const authFile = candidates.find((f) => existsSync(join(cwd, f)));
  let strategy: "jwt" | "database" = "jwt";
  if (authFile) {
    const src = readFileSync(join(cwd, authFile), "utf8");
    if (/strategy\s*:\s*["']database["']/.test(src)) strategy = "database";
    else if (/\badapter\s*:/.test(src) && !/strategy\s*:\s*["']jwt["']/.test(src)) strategy = "database";
  }
  return { appDir, configDir, authFile, strategy };
}

/** A relative import specifier from one file to another, without the extension. */
export function importPath(fromFile: string, toFile: string): string {
  let p = relative(dirname(fromFile), toFile).replace(/\\/g, "/").replace(/\.(ts|tsx|js|mjs)$/, "");
  if (!p.startsWith(".")) p = `./${p}`;
  return p;
}

const CONFIG = `import type { Personas } from "devdoor";

// Test users an agent can ask for by name, as in: npx devdoor url --as admin
// Use emails of users your seed data creates, or reserved test addresses.
// Never put passwords here.
export const personas: Personas = {
  admin: { email: "admin@devdoor.test", name: "Test Admin" },
  member: { email: "member@devdoor.test", name: "Test Member" },
};
`;

function routeJwt(configImport: string): string {
  return `import { createDoor } from "devdoor";
import { authjs } from "devdoor/authjs";
import { encode } from "next-auth/jwt";
import { personas } from "${configImport}";

// Dev-only sign-in door for coding agents. Answers 404 unless DEVDOOR_ENABLE=1,
// the app isn't in production mode, the host is localhost and the ticket is valid.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createDoor({
  personas,
  adapter: authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode }),
});
`;
}

function routeDatabase(configImport: string, authImport: string | undefined): string {
  const authLine = authImport
    ? `// TODO: pass the same Auth.js adapter that ${authImport} gives NextAuth({ adapter }).\n// For example, export it from there and import it here.\n`
    : `// TODO: pass the same Auth.js adapter you give NextAuth({ adapter }).\n`;
  return `import { createDoor } from "devdoor";
import { authjs, type AuthjsDatabaseAdapter } from "devdoor/authjs";
import { personas } from "${configImport}";

// Dev-only sign-in door for coding agents. Answers 404 unless DEVDOOR_ENABLE=1,
// the app isn't in production mode, the host is localhost and the ticket is valid.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

${authLine}const adapter: AuthjsDatabaseAdapter = {
  getUserByEmail() {
    throw new Error("devdoor: pass your Auth.js adapter in this file (see the TODO above).");
  },
  createSession() {
    throw new Error("devdoor: pass your Auth.js adapter in this file (see the TODO above).");
  },
};

export const GET = createDoor({
  personas,
  adapter: authjs({ strategy: "database", adapter }),
});
`;
}

/** Adds devdoor.config.ts and the door route to a Next.js + Auth.js app. Never overwrites a file. */
export function scaffold(cwd: string): ScaffoldResult {
  const found = detect(cwd);
  const result: ScaffoldResult = { created: [], kept: [], notes: [] };
  if (typeof found === "string") {
    result.skipped = found;
    return result;
  }

  const configFile = join(found.configDir, "devdoor.config.ts");
  const routeFile = join(found.appDir, "devdoor", "enter", "route.ts");
  const configImport = importPath(routeFile, configFile);

  const write = (file: string, content: string) => {
    const abs = join(cwd, file);
    if (existsSync(abs)) {
      result.kept.push(file);
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    result.created.push(file);
  };

  write(configFile, CONFIG);
  if (found.strategy === "database") {
    write(routeFile, routeDatabase(configImport, found.authFile));
    if (result.created.includes(routeFile)) {
      result.notes.push(`Your Auth.js config uses database sessions. Finish the TODO in ${routeFile} by passing it the same adapter.`);
    }
  } else {
    write(routeFile, routeJwt(configImport));
  }

  if (!hasAuthSecret(cwd)) {
    result.notes.push("No AUTH_SECRET found in your env files. The door signs sessions with it, so set it the way Auth.js asks.");
  }
  result.notes.push(`Edit ${configFile} so the test users match your seed data.`);
  return result;
}

function hasAuthSecret(cwd: string): boolean {
  if (process.env.AUTH_SECRET) return true;
  for (const f of [".env", ".env.local", ".env.development", ".env.development.local"]) {
    const p = join(cwd, f);
    if (existsSync(p) && /^\s*(export\s+)?AUTH_SECRET\s*=/m.test(readFileSync(p, "utf8"))) return true;
  }
  return false;
}
