import { NonceStore, verifyTicket, MIN_SECRET_LENGTH } from "./ticket.js";
import type { CookieToSet, DoorOptions, RefuseReason } from "./types.js";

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

function notFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Why the door would refuse to open in this process, or null when it is switched on. */
export function environmentRefusal(env: NodeJS.ProcessEnv = process.env, secret?: string): RefuseReason | null {
  if (env.NODE_ENV === "production") return "production";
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
    options.onRefuse?.(reason);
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

    const ticket = url.searchParams.get("t");
    if (!ticket) return refuse("ticket-missing");
    const checked = verifyTicket(ticket, secret);
    if (!checked.ok) return refuse(checked.reason);
    const { payload } = checked;

    if (!isSafeRedirect(payload.to)) return refuse("redirect");
    if (!Object.prototype.hasOwnProperty.call(options.personas, payload.p)) return refuse("persona");
    if (!nonceStore().claim(payload.n, payload.exp)) return refuse("ticket-used");

    const profile = options.personas[payload.p];
    const { cookies } = await options.adapter.createSession({ persona: payload.p, profile, request });

    const headers = new Headers({
      location: new URL(payload.to, url.origin).toString(),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    for (const c of cookies) headers.append("set-cookie", serializeCookie(c));
    return new Response(null, { status: 303, headers });
  };
}
