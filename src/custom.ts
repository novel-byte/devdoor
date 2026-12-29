import type { DoorAdapter, SessionRequest, SessionResult } from "./types.js";

/**
 * An adapter for apps with their own session code. Give it a function that
 * creates a session for the persona and returns the cookies to set.
 *
 * ```ts
 * custom(async ({ profile }) => {
 *   const user = await db.user.upsert({ where: { email: profile.email }, ... });
 *   const token = await sessions.create(user.id);
 *   return { cookies: [{ name: "sid", value: token, httpOnly: true }] };
 * })
 * ```
 */
export function custom(createSession: (input: SessionRequest) => Promise<SessionResult>): DoorAdapter {
  return { name: "custom", createSession };
}
