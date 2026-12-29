import { createDoor } from "devdoor";
import { authjs } from "devdoor/authjs";
import { encode } from "next-auth/jwt";
import { adapter, strategy } from "../../../auth";
import { personas } from "../../../devdoor.config";

// Node runtime: devdoor uses node:crypto.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createDoor({
  personas,
  adapter:
    strategy === "database"
      ? authjs({ strategy: "database", adapter: adapter as never })
      : authjs({ strategy: "jwt", secret: process.env.AUTH_SECRET!, encode }),
});
