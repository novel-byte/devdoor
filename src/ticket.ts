import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Tickets live this long by default. */
export const DEFAULT_TTL_SECONDS = 60;
/** No ticket is accepted with a longer life than this, whatever it claims. */
export const MAX_TTL_SECONDS = 300;
export const MIN_SECRET_LENGTH = 32;

export interface TicketPayload {
  /** What the ticket is for. Always "devdoor:enter". */
  aud: string;
  /** The origin the ticket was made for, such as "http://localhost:3000". */
  o: string;
  /** Persona key. */
  p: string;
  /** Path to land on after sign-in. */
  to: string;
  /** Issued at, seconds since epoch. */
  iat: number;
  /** Expires at, seconds since epoch. */
  exp: number;
  /** Random nonce, so each ticket is used once. */
  n: string;
}

const PREFIX = "v2";
export const TICKET_AUDIENCE = "devdoor:enter";

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function sign(data: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(data).digest();
}

export function assertSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `DEVDOOR_SECRET must be at least ${MIN_SECRET_LENGTH} characters. Run "npx devdoor init" to create one in .env.local.`,
    );
  }
}

/** The scheme, host and port of a URL, such as "http://localhost:3000". */
export function originOf(url: string): string {
  return new URL(url).origin;
}

export function mintTicket(
  input: { persona: string; origin: string; to?: string; ttlSeconds?: number; now?: number },
  secret: string,
): string {
  assertSecret(secret);
  const origin = originOf(input.origin);
  const ttl = Math.min(input.ttlSeconds ?? DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS);
  const iat = Math.floor((input.now ?? Date.now()) / 1000);
  const payload: TicketPayload = {
    aud: TICKET_AUDIENCE,
    o: origin,
    p: input.persona,
    to: input.to ?? "/",
    iat,
    exp: iat + ttl,
    n: b64url(randomBytes(12)),
  };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const data = `${PREFIX}.${body}`;
  return `${data}.${b64url(sign(data, secret))}`;
}

export type VerifyResult =
  | { ok: true; payload: TicketPayload }
  | { ok: false; reason: "ticket-invalid" | "ticket-expired" };

export function verifyTicket(ticket: string, secret: string, now = Date.now()): VerifyResult {
  const parts = ticket.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: "ticket-invalid" };
  const data = `${parts[0]}.${parts[1]}`;
  const expected = sign(data, secret);
  let given: Buffer;
  try {
    given = Buffer.from(parts[2], "base64url");
  } catch {
    return { ok: false, reason: "ticket-invalid" };
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "ticket-invalid" };
  }
  let payload: TicketPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "ticket-invalid" };
  }
  if (
    payload.aud !== TICKET_AUDIENCE ||
    typeof payload.o !== "string" ||
    typeof payload.p !== "string" ||
    typeof payload.to !== "string" ||
    typeof payload.iat !== "number" ||
    typeof payload.exp !== "number" ||
    typeof payload.n !== "string"
  ) {
    return { ok: false, reason: "ticket-invalid" };
  }
  const nowSec = Math.floor(now / 1000);
  if (payload.exp - payload.iat > MAX_TTL_SECONDS) return { ok: false, reason: "ticket-invalid" };
  if (payload.iat > nowSec + 5) return { ok: false, reason: "ticket-invalid" };
  if (nowSec >= payload.exp) return { ok: false, reason: "ticket-expired" };
  return { ok: true, payload };
}

/** Remembers used nonces until their ticket would have expired anyway. */
export class NonceStore {
  private used = new Map<string, number>();

  /** Returns false when the nonce was already used. */
  claim(nonce: string, expSeconds: number, now = Date.now()): boolean {
    const nowSec = Math.floor(now / 1000);
    for (const [n, exp] of this.used) if (exp <= nowSec) this.used.delete(n);
    if (this.used.has(nonce)) return false;
    this.used.set(nonce, expSeconds);
    return true;
  }
}
