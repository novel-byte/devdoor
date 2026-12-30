import { randomUUID } from "node:crypto";
import type { DoorAdapter, Persona, SessionRequest } from "./types.js";

/** The parts of an Auth.js database adapter that devdoor uses. */
export interface AuthjsDatabaseAdapter {
  getUserByEmail(email: string): Promise<{ id: string } | null> | { id: string } | null;
  createUser?(user: {
    id: string;
    email: string;
    name?: string | null;
    emailVerified: Date | null;
  }): Promise<{ id: string }> | { id: string };
  createSession(session: { sessionToken: string; userId: string; expires: Date }): unknown;
}

/** Auth.js's own JWT encoder, imported from "next-auth/jwt" or "@auth/core/jwt". */
export type AuthjsEncode = (params: {
  token: Record<string, unknown>;
  secret: string | string[];
  salt: string;
  maxAge?: number;
}) => Promise<string>;

interface Common {
  /** Session length in seconds. Defaults to one day, shorter than Auth.js's 30. */
  maxAge?: number;
  /**
   * Cookie name. Defaults to Auth.js v5's "authjs.session-token", with the
   * "__Secure-" prefix when the request came over https.
   */
  cookieName?: string;
}

export interface AuthjsJwtOptions extends Common {
  strategy: "jwt";
  /** The same AUTH_SECRET your Auth.js config uses. */
  secret: string | string[];
  encode: AuthjsEncode;
  /**
   * Builds the JWT claims for a persona. Defaults to { sub, name, email },
   * where sub is the persona's `id` or its email.
   */
  token?: (persona: Persona, key: string) => Record<string, unknown> | Promise<Record<string, unknown>>;
}

export interface AuthjsDatabaseOptions extends Common {
  strategy: "database";
  /** The same adapter object you pass to NextAuth({ adapter }). */
  adapter: AuthjsDatabaseAdapter;
  /** Create the user when no user has the persona's email. Defaults to true. */
  createMissingUsers?: boolean;
}

export type AuthjsOptions = AuthjsJwtOptions | AuthjsDatabaseOptions;

const DAY = 24 * 60 * 60;

function cookieNameFor(request: Request, override?: string): { name: string; secure: boolean } {
  const secure = new URL(request.url).protocol === "https:";
  if (override) return { name: override, secure };
  return { name: `${secure ? "__Secure-" : ""}authjs.session-token`, secure };
}

/**
 * Signs a persona in through Auth.js (NextAuth v5), using either session strategy.
 *
 * ```ts
 * import { encode } from "next-auth/jwt";
 * authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode })
 * // or
 * authjs({ strategy: "database", adapter: PrismaAdapter(prisma) })
 * ```
 */
export function authjs(options: AuthjsOptions): DoorAdapter {
  const maxAge = options.maxAge ?? DAY;

  return {
    name: `authjs-${options.strategy}`,
    async createSession({ persona, profile, request }: SessionRequest) {
      const { name, secure } = cookieNameFor(request, options.cookieName);
      const life = typeof profile.maxAge === "number" && profile.maxAge > 0 ? profile.maxAge : maxAge;
      const cookie = { name, httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: life };

      if (options.strategy === "jwt") {
        const secrets = Array.isArray(options.secret) ? options.secret : [options.secret];
        if (!secrets.length || secrets.some((x) => typeof x !== "string" || x.length === 0)) {
          throw new Error("AUTH_SECRET is missing. Set it in .env.local the way Auth.js asks (npx auth secret), then restart the dev server.");
        }
        if (typeof options.encode !== "function") {
          throw new Error('pass Auth.js\'s encode: import { encode } from "next-auth/jwt".');
        }
        const claims = options.token
          ? await options.token(profile, persona)
          : {
              sub: typeof profile.id === "string" ? profile.id : profile.email,
              name: profile.name ?? persona,
              email: profile.email,
            };
        const value = await options.encode({ token: claims, secret: options.secret, salt: name, maxAge: life });
        return { cookies: [{ ...cookie, value }] };
      }

      const db = options.adapter;
      if (!db || typeof db.getUserByEmail !== "function" || typeof db.createSession !== "function") {
        throw new Error("the database strategy needs the same Auth.js adapter you pass to NextAuth({ adapter }).");
      }
      let user = await db.getUserByEmail(profile.email);
      if (!user) {
        if (options.createMissingUsers === false || !db.createUser) {
          throw new Error(`devdoor: no user with email ${profile.email} for persona "${persona}".`);
        }
        user = await db.createUser({
          id: randomUUID(),
          email: profile.email,
          name: profile.name ?? persona,
          emailVerified: null,
        });
      }
      const sessionToken = randomUUID();
      await db.createSession({ sessionToken, userId: user.id, expires: new Date(Date.now() + life * 1000) });
      return { cookies: [{ ...cookie, value: sessionToken }] };
    },
  };
}
