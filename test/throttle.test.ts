import { describe, expect, it, vi } from "vitest";
import { createDoor, FailureThrottle, mintTicket } from "../src/index";
import { custom } from "../src/custom";

const ORIGIN = "http://localhost:3000";

// Its own file: the door's throttle is shared per process, and this test locks it.
const SECRET = "t".repeat(40);

describe("bad-ticket throttle", () => {
  it("locks after ten bad tickets in a minute, then reopens", () => {
    const t = new FailureThrottle(10, 60_000);
    for (let i = 0; i < 9; i++) t.fail(1_000 + i);
    expect(t.locked(2_000)).toBe(false);
    t.fail(2_000);
    expect(t.locked(2_001)).toBe(true);
    expect(t.locked(62_001)).toBe(false);
  });

  it("shuts the door, even for a good ticket, after a flood of bad ones", async () => {
    process.env.NODE_ENV = "development";
    process.env.DEVDOOR_ENABLE = "1";
    process.env.DEVDOOR_SECRET = SECRET;
    const seen: string[] = [];
    const door = createDoor({
      personas: { admin: { email: "a@devdoor.test" } },
      adapter: custom(async () => ({ cookies: [{ name: "sid", value: "x" }] })),
      onRefuse: (r) => seen.push(r),
    });
    const bad = mintTicket({ origin: ORIGIN, persona: "admin" }, "w".repeat(40));
    for (let i = 0; i < 10; i++) {
      await door(new Request(`http://localhost:3000/devdoor/enter?t=${bad}`, { headers: { host: "localhost:3000" } }));
    }
    const good = mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET);
    const res = await door(new Request(`http://localhost:3000/devdoor/enter?t=${good}`, { headers: { host: "localhost:3000" } }));
    expect(res.status).toBe(404);
    expect(seen.at(-1)).toBe("locked");
  });
});
