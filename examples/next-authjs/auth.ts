import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { memoryAdapter } from "./lib/memory-adapter";

// The example signs people in with GitHub only, so there is no password form at all:
// exactly the kind of app an agent can't get into without devdoor.
// EXAMPLE_SESSION_STRATEGY=database switches to database sessions.
export const strategy = process.env.EXAMPLE_SESSION_STRATEGY === "database" ? "database" : "jwt";
export const adapter = memoryAdapter();

export const { handlers, auth } = NextAuth({
  providers: [GitHub({ clientId: process.env.AUTH_GITHUB_ID ?? "unused", clientSecret: process.env.AUTH_GITHUB_SECRET ?? "unused" })],
  adapter,
  session: { strategy },
  trustHost: true,
});
