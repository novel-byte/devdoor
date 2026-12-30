import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mintTicket, MIN_SECRET_LENGTH, DEFAULT_TTL_SECONDS } from "./ticket.js";
import { detect, scaffold } from "./scaffold.js";
import { HOSTED_ENV_VARS } from "./door.js";

const HELP = `devdoor: a dev-only sign-in door for coding agents

Usage:
  devdoor init [--no-scaffold]         Set up devdoor: DEVDOOR_SECRET and DEVDOOR_ENABLE=1 in .env.local,
                                       .gitignore lines, and for Next.js + Auth.js the sign-in route
                                       and devdoor.config.ts (existing files are never overwritten)
  devdoor url --as <persona> [--to /path] [--base http://localhost:3000]
                                       Print a one-time sign-in link (valid ${DEFAULT_TTL_SECONDS}s, single use)
  devdoor state --as <persona> [--to /path] [-o .devdoor/<persona>.json]
                                       Sign in with Playwright and save a storage-state file
  devdoor doctor                       Check the setup: secrets, versions, session strategy, the route,
                                       test users and network exposure (works offline)

Options:
  --path <path>   Where the door route is mounted (default /devdoor/enter)
  --ttl <secs>    Ticket life in seconds (default ${DEFAULT_TTL_SECONDS}, at most 300)
  --cwd <dir>     Project folder (default: current folder)
`;

type Flags = Record<string, string | true>;

function parseArgs(argv: string[]): { cmd: string | undefined; flags: Flags } {
  const [cmd, ...rest] = argv;
  const flags: Flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "-o") {
      flags.out = rest[++i] ?? true;
    } else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (rest[i + 1] && !rest[i + 1].startsWith("-")) flags[k] = rest[++i];
      else flags[k] = true;
    }
  }
  return { cmd, flags };
}

/** Reads DEVDOOR_* values from the environment, then .env.local, .env.development.local and .env. */
export function loadEnv(cwd: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of [".env", ".env.development.local", ".env.local"]) {
    const p = join(cwd, file);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?(DEVDOOR_[A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  for (const [k, v] of Object.entries(env)) if (k.startsWith("DEVDOOR_") && v !== undefined) out[k] = v;
  return out;
}

function fail(msg: string): never {
  process.stderr.write(`devdoor: ${msg}\n`);
  process.exit(1);
}

function str(flags: Flags, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : undefined;
}

export function buildUrl(opts: {
  persona: string;
  to?: string;
  base?: string;
  path?: string;
  ttl?: number;
  secret: string;
}): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.persona)) throw new Error(`persona must be letters, digits, - or _`);
  const url = new URL(opts.path ?? "/devdoor/enter", opts.base ?? "http://localhost:3000");
  const ticket = mintTicket({ persona: opts.persona, origin: url.origin, to: opts.to ?? "/", ttlSeconds: opts.ttl }, opts.secret);
  url.searchParams.set("t", ticket);
  return url.toString();
}

function urlFromFlags(flags: Flags, cwd: string): { url: string; persona: string; to: string } {
  const persona = str(flags, "as");
  if (!persona) fail("--as <persona> is required, for example --as admin");
  const env = loadEnv(cwd);
  const secret = env.DEVDOOR_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) fail('no DEVDOOR_SECRET found. Run "npx devdoor init" first.');
  const to = str(flags, "to") ?? "/";
  const ttl = str(flags, "ttl") ? Number(str(flags, "ttl")) : undefined;
  try {
    const url = buildUrl({
      persona,
      to,
      base: str(flags, "base") ?? env.DEVDOOR_BASE_URL,
      path: str(flags, "path") ?? env.DEVDOOR_PATH,
      ttl,
      secret,
    });
    if (env.DEVDOOR_ENABLE !== "1") {
      process.stderr.write('devdoor: warning: DEVDOOR_ENABLE isn\'t "1" in .env.local, so the door will answer 404. Run "npx devdoor init".\n');
    }
    return { url, persona, to };
  } catch (e) {
    fail((e as Error).message);
  }
}

function ensureLine(file: string, line: string): boolean {
  const content = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (content.split(/\r?\n/).some((l) => l.trim() === line)) return false;
  appendFileSync(file, `${content && !content.endsWith("\n") ? "\n" : ""}${line}\n`);
  return true;
}

function init(cwd: string, flags: Flags = {}): void {
  const envFile = join(cwd, ".env.local");
  const env = loadEnv(cwd, {});
  if (!env.DEVDOOR_SECRET) {
    ensureLine(envFile, `DEVDOOR_SECRET=${randomBytes(32).toString("base64url")}`);
    console.log("Added DEVDOOR_SECRET to .env.local");
  } else console.log("DEVDOOR_SECRET is already set");
  if (env.DEVDOOR_ENABLE !== "1") {
    ensureLine(envFile, "DEVDOOR_ENABLE=1");
    console.log("Added DEVDOOR_ENABLE=1 to .env.local");
  }
  const gi = join(cwd, ".gitignore");
  if (ensureLine(gi, ".env.local")) console.log("Added .env.local to .gitignore");
  if (ensureLine(gi, ".devdoor/")) console.log("Added .devdoor/ to .gitignore");
  if (flags["no-scaffold"]) {
    console.log('Next: mount the door at /devdoor/enter, then run "npx devdoor url --as <persona>".');
    return;
  }
  const s = scaffold(cwd);
  for (const f of s.created) console.log(`Created ${f}`);
  for (const f of s.kept) console.log(`Kept your existing ${f}`);
  if (s.skipped) {
    console.log(s.skipped);
    return;
  }
  for (const n of s.notes) console.log(`note: ${n}`);
  console.log('Next: start your dev server, then run "npx devdoor url --as admin --to /".');
}

function gitignoreCovers(cwd: string, name: string): boolean {
  const gi = join(cwd, ".gitignore");
  if (!existsSync(gi)) return false;
  const lines = readFileSync(gi, "utf8").split(/\r?\n/).map((l) => l.trim());
  const bare = name.replace(/\/$/, "");
  return lines.some(
    (l) => l === name || l === bare || l === `/${bare}` || l === `/${name}` || (name.startsWith(".env") && (l === ".env*" || l === ".env*.local")),
  );
}

export function doctor(cwd: string): { problems: string[]; notes: string[] } {
  const problems: string[] = [];
  const notes: string[] = [];
  const env = loadEnv(cwd, {});
  if (!env.DEVDOOR_SECRET) problems.push('No DEVDOOR_SECRET. Run "npx devdoor init".');
  else if (env.DEVDOOR_SECRET.length < MIN_SECRET_LENGTH) problems.push(`DEVDOOR_SECRET is shorter than ${MIN_SECRET_LENGTH} characters.`);
  for (const committed of [".env", ".env.development", ".env.production"]) {
    const p = join(cwd, committed);
    if (existsSync(p) && /^\s*DEVDOOR_(SECRET|ENABLE)\s*=/m.test(readFileSync(p, "utf8"))) {
      problems.push(`${committed} sets DEVDOOR_SECRET or DEVDOOR_ENABLE. Move them to .env.local, which stays out of git.`);
    }
  }
  if (!gitignoreCovers(cwd, ".env.local")) problems.push(".gitignore doesn't cover .env.local.");
  if (!gitignoreCovers(cwd, ".devdoor/")) problems.push(".gitignore doesn't cover .devdoor/, where saved sessions go.");
  if (env.DEVDOOR_ENABLE !== "1") notes.push("DEVDOOR_ENABLE isn't 1, so the door answers 404 until you set it in .env.local.");

  const pkgPath = join(cwd, "package.json");
  const pkg = existsSync(pkgPath) ? (JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, any>) : null;
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  if (deps["next-auth"]) {
    const hasAuthSecret = [".env", ".env.local", ".env.development", ".env.development.local"].some((f) => {
      const p = join(cwd, f);
      return existsSync(p) && /^\s*(export\s+)?AUTH_SECRET\s*=\s*\S/m.test(readFileSync(p, "utf8"));
    });
    if (!hasAuthSecret && !process.env.AUTH_SECRET) problems.push("No AUTH_SECRET in your env files. Auth.js and the door both need it (npx auth secret).");
  }
  if (deps.next) {
    const routes = ["app/devdoor/enter/route.ts", "app/devdoor/enter/route.js", "src/app/devdoor/enter/route.ts", "src/app/devdoor/enter/route.js"];
    const route = routes.find((r) => existsSync(join(cwd, r)));
    if (!route) {
      notes.push('No door route at app/devdoor/enter/route.ts. Run "npx devdoor init" to add it, or check where you mounted createDoor().');
    } else {
      const routeSrc = readFileSync(join(cwd, route), "utf8");
      if (routeSrc.includes("pass your Auth.js adapter in this file")) {
        problems.push(`${route} still has the placeholder adapter. Pass the same Auth.js adapter your auth config uses (see the TODO in that file).`);
      }
      if (deps["next-auth"]) checkAuthjs(cwd, routeSrc, problems, notes);
    }
    const devScript = String(pkg?.scripts?.dev ?? "");
    if (devScript.includes("next dev") && !/(-H|--hostname)\s+(localhost|127\.0\.0\.1)/.test(devScript)) {
      notes.push('"next dev" listens on every network interface by default. To keep the dev server on this machine only, use "next dev -H localhost".');
    }
  }
  checkVersions(cwd, notes);
  checkPersonas(cwd, notes);
  for (const f of [".env", ".env.local", ".env.development", ".env.development.local"]) {
    const p = join(cwd, f);
    if (existsSync(p) && /^\s*(export\s+)?NODE_ENV\s*=\s*["']?production/m.test(readFileSync(p, "utf8"))) {
      notes.push(`${f} sets NODE_ENV=production, so the door stays shut. It only opens when NODE_ENV is development or test.`);
    }
  }
  const hosted = HOSTED_ENV_VARS.filter((v) => process.env[v]);
  if (hosted.length) notes.push(`${hosted.join(", ")} is set in this shell, which looks like a hosting platform. The door refuses to open while it is set.`);
  return { problems, notes };
}

/** The installed version of a package, read from node_modules. Never touches the network. */
function installedVersion(cwd: string, name: string): string | null {
  try {
    return String(JSON.parse(readFileSync(join(cwd, "node_modules", name, "package.json"), "utf8")).version);
  } catch {
    return null;
  }
}

/** The versions devdoor's CI tests. Anything else gets a warning, not an error. */
export const TESTED_RANGES = {
  node: "20 or later",
  next: "15.5 to 16.x",
  "next-auth": "5.0.0-beta.25 to 5.0.0-beta.32",
} as const;

export function isTestedVersion(name: "node" | "next" | "next-auth", version: string): boolean {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(version);
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  const pre = m[4];
  if (name === "node") return major >= 20;
  if (name === "next") return !pre && ((major === 15 && minor >= 5) || major === 16);
  const beta = /^beta\.(\d+)$/.exec(pre ?? "");
  return major === 5 && minor === 0 && Number(m[3]) === 0 && !!beta && Number(beta[1]) >= 25 && Number(beta[1]) <= 32;
}

function checkVersions(cwd: string, notes: string[]): void {
  const found: Array<["node" | "next" | "next-auth", string | null]> = [
    ["node", process.versions.node],
    ["next", installedVersion(cwd, "next")],
    ["next-auth", installedVersion(cwd, "next-auth")],
  ];
  for (const [name, version] of found) {
    if (version && !isTestedVersion(name, version)) {
      notes.push(
        `${name} ${version} is outside the versions devdoor is tested with (${TESTED_RANGES[name]}). It may still work; this isn't a security problem, just untested.`,
      );
    }
  }
}

const RESERVED_EMAIL = /@([a-z0-9-]+\.)*(test|example|invalid|localhost)$|@(example\.(com|org|net))$/i;

function checkPersonas(cwd: string, notes: string[]): void {
  const config = ["devdoor.config.ts", "devdoor.config.js", "devdoor.config.mjs", "src/devdoor.config.ts"].find((f) => existsSync(join(cwd, f)));
  if (!config) return;
  const emails = [...readFileSync(join(cwd, config), "utf8").matchAll(/email\s*:\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  const real = emails.filter((e) => !RESERVED_EMAIL.test(e));
  if (real.length) {
    notes.push(
      `${config} uses ${real.join(", ")}. Make sure these are test users in your dev database, not real people: with database sessions devdoor signs in as whoever has that email. Reserved test domains such as devdoor.test can never belong to anyone.`,
    );
  }
}

function checkAuthjs(cwd: string, routeSrc: string, problems: string[], notes: string[]): void {
  const found = detect(cwd);
  if (typeof found === "string" || !found.authFile) return;
  const authSrc = readFileSync(join(cwd, found.authFile), "utf8");
  const routeDb = /strategy\s*:\s*["']database["']/.test(routeSrc);
  const routeJwt = /strategy\s*:\s*["']jwt["']/.test(routeSrc);
  // Only compare when both files name one strategy outright; a strategy chosen at runtime can't be checked here.
  const routeStrategy = routeDb !== routeJwt ? (routeDb ? "database" : "jwt") : null;
  const literal = /strategy\s*:\s*["'](jwt|database)["']/.test(authSrc);
  notes.push(`Auth.js session strategy: ${found.strategy} (${literal ? "read from" : "best guess from"} ${found.authFile}).`);
  if (literal && routeStrategy && routeStrategy !== found.strategy) {
    problems.push(
      `${found.authFile} looks like it uses ${found.strategy} sessions, but the door route makes ${routeStrategy} sessions. Auth.js won't accept them; make the route match.`,
    );
  }
  const callbacks = /callbacks\s*:/.test(authSrc);
  if (callbacks && /\bsignIn\s*[(:]/.test(authSrc)) {
    notes.push(`${found.authFile} has a signIn callback. devdoor doesn't run it, so any checks or side effects there are skipped for test users.`);
  }
  if (found.strategy === "jwt" && callbacks && /\bjwt\s*[(:]/.test(authSrc) && !/\btoken\s*:/.test(routeSrc)) {
    notes.push(
      `${found.authFile} has a jwt callback. Claims it adds at sign-in (such as a role or user id) won't be in devdoor's session unless you pass the token option in the door route. See "How the session works" in the README.`,
    );
  }
}

async function state(flags: Flags, cwd: string): Promise<void> {
  const { url, persona, to } = urlFromFlags(flags, cwd);
  const out = resolve(cwd, str(flags, "out") ?? join(".devdoor", `${persona}.json`));
  let pw: typeof import("playwright");
  try {
    pw = await import("playwright");
  } catch {
    fail('"devdoor state" needs Playwright: npm install -D playwright && npx playwright install chromium');
  }
  const browser = await pw.chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const res = await page.goto(url);
    if (!res || res.status() >= 400) fail(`the door answered ${res?.status() ?? "nothing"}. Is the dev server running with DEVDOOR_ENABLE=1?`);
    const landed = new URL(page.url());
    if (landed.pathname !== new URL(to, landed.origin).pathname) {
      process.stderr.write(`devdoor: landed on ${landed.pathname}, not ${to}. The session may not have been accepted.\n`);
    }
    mkdirSync(dirname(out), { recursive: true });
    await context.storageState({ path: out });
    chmodSync(out, 0o600);
    console.log(out);
  } finally {
    await browser.close();
  }
}

export async function main(): Promise<void> {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const cwd = resolve(str(flags, "cwd") ?? process.cwd());
  switch (cmd) {
    case "init":
      return init(cwd, flags);
    case "url":
      console.log(urlFromFlags(flags, cwd).url);
      return;
    case "state":
      return state(flags, cwd);
    case "doctor": {
      const { problems, notes } = doctor(cwd);
      for (const n of notes) console.log(`warning: ${n}`);
      for (const p of problems) console.log(`error: ${p}`);
      if (problems.length) {
        console.log(`${problems.length} error${problems.length === 1 ? "" : "s"} to fix before the door will work safely.`);
        process.exit(1);
      }
      console.log(notes.length ? "ok: no errors (warnings above are worth a look)" : "ok: no errors or warnings");
      return;
    }
    case undefined:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return;
    default:
      fail(`unknown command "${cmd}". Run "devdoor help".`);
  }
}

