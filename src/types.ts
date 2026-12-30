/** A test user the agent can ask for by name, such as "admin". Never a password. */
export interface Persona {
  email: string;
  name?: string;
  /** Session length in seconds for this persona, overriding the adapter's maxAge. */
  maxAge?: number;
  /** Anything your adapter needs to find or create the user, such as a role. */
  [key: string]: unknown;
}

export type Personas = Record<string, Persona>;

export interface CookieToSet {
  name: string;
  value: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
  /** Seconds. */
  maxAge?: number;
}

export interface SessionRequest {
  /** The persona's key, such as "admin". */
  persona: string;
  profile: Persona;
  request: Request;
}

export interface SessionResult {
  cookies: CookieToSet[];
}

/** Creates a real session through your app's own auth library and returns the cookies to set. */
export interface DoorAdapter {
  name: string;
  createSession(input: SessionRequest): Promise<SessionResult>;
}

export interface DoorOptions {
  personas: Personas;
  adapter: DoorAdapter;
  /**
   * Host names the door answers on. Defaults to localhost, 127.0.0.1, [::1]
   * and any *.localhost name.
   */
  allowedHosts?: string[];
  /** Read from process.env.DEVDOOR_SECRET when left out. */
  secret?: string;
  /**
   * Called with the reason a request was refused. The response is a 404 either way.
   * Without it, devdoor prints the reason and a fix to the server console in development.
   */
  onRefuse?: (reason: RefuseReason) => void;
}

export type RefuseReason =
  | "production"
  | "environment"
  | "origin"
  | "hosted"
  | "not-enabled"
  | "no-secret"
  | "host"
  | "forwarded"
  | "locked"
  | "method"
  | "ticket-missing"
  | "ticket-invalid"
  | "ticket-expired"
  | "ticket-used"
  | "persona"
  | "redirect";
