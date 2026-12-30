import type { Personas } from "devdoor";

// Test users an agent can ask for by name. No passwords anywhere.
export const personas: Personas = {
  admin: { email: "admin@devdoor.test", name: "Ada Admin" },
  member: { email: "member@devdoor.test", name: "Mo Member" },
  // A short session, used by the end-to-end test that checks sessions expire.
  brief: { email: "brief@devdoor.test", name: "Brief Session", maxAge: 3 },
};
