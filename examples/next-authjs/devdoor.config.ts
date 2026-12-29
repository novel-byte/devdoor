import type { Personas } from "devdoor";

// Test users an agent can ask for by name. No passwords anywhere.
export const personas: Personas = {
  admin: { email: "admin@devdoor.test", name: "Ada Admin" },
  member: { email: "member@devdoor.test", name: "Mo Member" },
};
