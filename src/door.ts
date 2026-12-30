import { NonceStore, verifyTicket, MIN_SECRET_LENGTH } from "./ticket.js";
import type { CookieToSet, DoorOptions, RefuseReason } from "./types.js";
import { redactSecrets } from "./redact.js";

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];

/** One nonce store per process, so hot reloads in dev don't forget used tickets. */
const STORE_KEY = Symbol.for("devdoor.nonces");
function nonceStore(): NonceStore {
  const g = globalThis as unknown as Record<symbol, NonceStore | undefined>;
  return (g[STORE_KEY] ??= new NonceStore());
}

export function isAllowedHost(hostname: string, allowed: string[] = DEFAULT_HOSTS): boolean {
  const h = hostname.toLowerCase();
  if (allowed.includes(h)) return true;
  return h.endsWith(".localhost");
}

/** Only same-site relative paths, so the door can't be turned into an open redirect. */
export function isSafeRedirect(to: string): boolean {
  if (!to.startsWith("/")) return false;
  if (to.startsWith("//") || to.startsWith("/\\")) return false;
  if (/[\u0000-\u001f]/.test(to)) return false;
  return true;
}

export function serializeCookie(c: CookieToSet): string {
  const parts = [`${c.name}=${encodeURIComponent(c.value)}`];
  parts.push(`Path=${c.path ?? "/"}`);
  if (c.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(c.maxAge)}`);
  if (c.httpOnly ?? true) parts.push("HttpOnly");
  if (c.secure) parts.push("Secure");
  parts.push(`SameSite=${capitalize(c.sameSite ?? "lax")}`);
  return parts.join("; ");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1", "localhost"]);

/**
 * Best-effort check that a request didn't come from another machine or through a proxy
 * or tunnel. Next.js dev fills x-forwarded-for with the caller's address when the
 * caller doesn't send one, so a plain request from another device on the network is
 * refused here. A caller can forge these headers, so the ticket stays the real lock.
 */
export function forwardedRefusal(headers: Headers, allowedHosts?: string[]): boolean {
  const xff = headers.get("x-forwarded-for");
  if (xff && xff.split(",").some((a) => !LOOPBACK.has(a.trim().toLowerCase()))) return true;
  for (const h of ["x-real-ip", "cf-connecting-ip", "true-client-ip"]) {
    const v = headers.get(h);
    if (v && !LOOPBACK.has(v.trim().toLowerCase())) return true;
  }
  if (headers.get("forwarded")) return true;
  const xfh = headers.get("x-forwarded-host");
  if (xfh && !isAllowedHost(new URL(`http://${xfh.split(",")[0].trim()}`).hostname, allowedHosts)) return true;
  return false;
}

const HINTS: Partial<Record<RefuseReason, string>> = {
  environment: "NODE_ENV isn't \"development\" or \"test\", so the door stays shut. Run the app with next dev.",
  origin: "the link was made for a different address. Make it with --base set to the address you open, such as http://localhost:3000.",
  hosted: "a hosting platform's environment variable is set, so this looks like a deployment. The door only opens on your own machine.",
  "not-enabled": 'DEVDOOR_ENABLE isn\'t "1". Add DEVDOOR_ENABLE=1 to .env.local (npx devdoor init does it) and restart the dev server.',
  "no-secret": 'DEVDOOR_SECRET is missing or shorter than 32 characters. Run "npx devdoor init" and restart the dev server.',
  host: "the request's host isn't localhost, 127.0.0.1 or *.localhost. Open the link on the machine running the dev server.",
  forwarded: "the request came from another address or through a proxy or tunnel. Open the link on the machine running the dev server.",
  method: "only GET opens the door.",
  "ticket-missing": 'the link has no ticket. Get one with "npx devdoor url --as <persona>".',
  "ticket-invalid": "the ticket wasn't signed with this app's DEVDOOR_SECRET. Run the CLI in the same project folder as the dev server.",
  "ticket-expired": "the link is older than its 60 seconds. Get a new one.",
  "ticket-used": "this link was already used. Each link works once; get a new one.",
  persona: "that persona isn't in devdoor.config.ts.",
  redirect: "--to must be a path on this site, such as /dashboard.",
  locked: "too many bad tickets in the last minute, so the door is shut for a minute.",
};

/** The console message for a refusal in development. */
export function refusalHint(reason: RefuseReason): string {
  return `[devdoor] 404 (${reason}): ${HINTS[reason] ?? "refused."}`;
}

/** Counts bad tickets so a flood of guesses shuts the door for a minute. */
export class FailureThrottle {
  private times: number[] = [];
  private lockedUntil = 0;
  constructor(private limit = 10, private windowMs = 60_000) {}
  locked(now = Date.now()): boolean {
    return now < this.lockedUntil;
  }
  fail(now = Date.now()): void {
    this.times = this.times.filter((t) => now - t < this.windowMs);
    this.times.push(now);
    if (this.times.length >= this.limit) {
      this.lockedUntil = now + this.windowMs;
      this.times = [];
    }
  }
}

const THROTTLE_KEY = Symbol.for("devdoor.throttle");
function throttle(): FailureThrottle {
  const g = globalThis as unknown as Record<symbol, FailureThrottle | undefined>;
  return (g[THROTTLE_KEY] ??= new FailureThrottle());
}

function notFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * Environment variables that hosting platforms set on deployed apps. If any is present
 * the door stays shut, even when someone runs a deployment with NODE_ENV=development.
 */
export const HOSTED_ENV_VARS = [
  "VERCEL",
  "NETLIFY",
  "RENDER",
  "FLY_APP_NAME",
  "RAILWAY_ENVIRONMENT",
  "K_SERVICE",
  "AWS_LAMBDA_FUNCTION_NAME",
  "AWS_EXECUTION_ENV",
  "DYNO",
  "CF_PAGES",
  "WEBSITE_SITE_NAME",
];

/** Why the door would refuse to open in this process, or null when it is switched on. */
export function environmentRefusal(env: NodeJS.ProcessEnv = process.env, secret?: string): RefuseReason | null {
  if (env.NODE_ENV === "production") return "production";
  // Fail closed: only the modes a local dev server or a test runner use.
  if (env.NODE_ENV !== "development" && env.NODE_ENV !== "test") return "environment";
  if (HOSTED_ENV_VARS.some((k) => env[k])) return "hosted";
  if (env.DEVDOOR_ENABLE !== "1") return "not-enabled";
  const s = secret ?? env.DEVDOOR_SECRET;
  if (!s || s.length < MIN_SECRET_LENGTH) return "no-secret";
  return null;
}

/**
 * Builds the door: a GET handler that takes a one-time ticket from the devdoor CLI,
 * creates a session for the ticket's persona through your auth library, sets the
 * cookie and redirects. Any request that fails a guard gets a plain 404.
 *
 * Works with any framework that speaks the web Request and Response types, such as
 * Next.js route handlers (`export const GET = createDoor(...)`) and Hono.
 */
export function createDoor(options: DoorOptions): (request: Request) => Promise<Response> {
  const refuse = (reason: RefuseReason) => {
    if (options.onRefuse) options.onRefuse(reason);
    else if (process.env.NODE_ENV !== "production") console.warn(refusalHint(reason));
    if (reason.startsWith("ticket-") && reason !== "ticket-missing") throttle().fail();
    return notFound();
  };

  return async function door(request: Request): Promise<Response> {
    const envReason = environmentRefusal(process.env, options.secret);
    if (envReason) return refuse(envReason);
    const secret = (options.secret ?? process.env.DEVDOOR_SECRET) as string;

    if (request.method !== "GET") return refuse("method");

    const url = new URL(request.url);
    const hostHeader = request.headers.get("host");
    const headerHost = hostHeader ? new URL(`http://${hostHeader}`).hostname : url.hostname;
    if (!isAllowedHost(url.hostname, options.allowedHosts) || !isAllowedHost(headerHost, options.allowedHosts)) {
      return refuse("host");
    }
    if (forwardedRefusal(request.headers, options.allowedHosts)) return refuse("forwarded");
    if (throttle().locked()) return refuse("locked");

    const ticket = url.searchParams.get("t");
    if (!ticket) return refuse("ticket-missing");
    const checked = verifyTicket(ticket, secret);
    if (!checked.ok) return refuse(checked.reason);
    const { payload } = checked;
    if (payload.o !== url.origin) return refuse("origin");

    if (!isSafeRedirect(payload.to)) return refuse("redirect");
    if (!Object.prototype.hasOwnProperty.call(options.personas, payload.p)) return refuse("persona");
    if (!nonceStore().claim(payload.n, payload.exp)) return refuse("ticket-used");

    const profile = options.personas[payload.p];
    let cookies;
    try {
      ({ cookies } = await options.adapter.createSession({ persona: payload.p, profile, request }));
    } catch (e) {
      // Only reached with a valid, fresh ticket, so the message goes to the developer,
      // with secret values and connection-string passwords taken out.
      const message = redactSecrets(e instanceof Error ? e.message : String(e), process.env, [secret]);
      console.error(`[devdoor] couldn't create a session for "${payload.p}": ${message}`);
      return new Response(`devdoor couldn't create a session for "${payload.p}": ${message}\n`, {
        status: 500,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const headers = new Headers({
      location: new URL(payload.to, url.origin).toString(),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    for (const c of cookies) headers.append("set-cookie", serializeCookie(c));
    return new Response(null, { status: 303, headers });
  };
}
