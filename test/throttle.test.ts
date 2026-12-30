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

  it("counts only failures inside the last minute", () => {
    const t = new FailureThrottle(10, 60_000);
    t.fail(0); // a minute old by the time the others arrive, so it no longer counts
    for (let i = 0; i < 9; i++) t.fail(60_000 + i);
    expect(t.locked(60_010)).toBe(false);
    t.fail(60_010); // the tenth inside one minute
    expect(t.locked(60_011)).toBe(true);
  });

  it("stays locked for exactly one minute and starts counting again from zero", () => {
    const t = new FailureThrottle(10, 60_000);
    for (let i = 0; i < 10; i++) t.fail(1_000);
    expect(t.locked(60_999)).toBe(true);
    expect(t.locked(61_000)).toBe(false);
    t.fail(61_000);
    expect(t.locked(61_001)).toBe(false);
  });

  it("doesn't count missing links, foreign hosts, proxies or unknown personas", async () => {
    process.env.NODE_ENV = "development";
    process.env.DEVDOOR_ENABLE = "1";
    process.env.DEVDOOR_SECRET = SECRET;
    const seen: string[] = [];
    const door = createDoor({
      personas: { admin: { email: "a@devdoor.test" } },
      adapter: custom(async () => ({ cookies: [{ name: "sid", value: "x" }] })),
      onRefuse: (r) => seen.push(r),
    });
    const at = (t: string | null, host = "localhost:3000", extra: Record<string, string> = {}) =>
      new Request(`http://${host}/devdoor/enter${t ? `?t=${t}` : ""}`, { headers: { host, ...extra } });
    for (let i = 0; i < 15; i++) {
      await door(at(null));
      await door(at(mintTicket({ origin: "http://192.168.1.20:3000", persona: "admin" }, SECRET), "192.168.1.20:3000"));
      await door(at(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET), "localhost:3000", { "x-forwarded-for": "203.0.113.9" }));
      await door(at(mintTicket({ origin: ORIGIN, persona: "nobody" }, SECRET)));
    }
    expect(new Set(seen)).toEqual(new Set(["ticket-missing", "host", "forwarded", "persona"]));
    const res = await door(at(mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET)));
    expect(res.status).toBe(303);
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
