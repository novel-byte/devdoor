import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mintTicket, verifyTicket, NonceStore } from "../src/ticket";

const ORIGIN = "http://localhost:3000";

const SECRET = "s".repeat(40);

describe("tickets", () => {
  it("round-trips a fresh ticket", () => {
    const t = mintTicket({ origin: ORIGIN, persona: "admin", to: "/dashboard" }, SECRET);
    const r = verifyTicket(t, SECRET);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.p).toBe("admin");
      expect(r.payload.to).toBe("/dashboard");
      expect(r.payload.exp - r.payload.iat).toBe(60);
    }
  });

  it("refuses a ticket signed with another secret", () => {
    const t = mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET);
    expect(verifyTicket(t, "x".repeat(40))).toEqual({ ok: false, reason: "ticket-invalid" });
  });

  it("refuses a tampered payload", () => {
    const [v, , sig] = mintTicket({ origin: ORIGIN, persona: "member" }, SECRET).split(".");
    const forged = Buffer.from(JSON.stringify({ p: "admin", to: "/", iat: 1, exp: 9e9, n: "x" })).toString("base64url");
    expect(verifyTicket(`${v}.${forged}.${sig}`, SECRET).ok).toBe(false);
  });

  it("refuses an expired ticket", () => {
    const t = mintTicket({ origin: ORIGIN, persona: "admin", now: Date.now() - 61_000 }, SECRET);
    expect(verifyTicket(t, SECRET)).toEqual({ ok: false, reason: "ticket-expired" });
  });

  it("caps the life of a ticket at 300 seconds", () => {
    const t = mintTicket({ origin: ORIGIN, persona: "admin", ttlSeconds: 10_000 }, SECRET);
    const r = verifyTicket(t, SECRET);
    expect(r.ok && r.payload.exp - r.payload.iat).toBe(300);
  });

  it("refuses short secrets when minting", () => {
    expect(() => mintTicket({ origin: ORIGIN, persona: "admin" }, "short")).toThrow(/at least 32/);
  });

  it("records the origin and purpose, and refuses tickets with another purpose", () => {
    const t = mintTicket({ origin: "http://localhost:3000/some/path", persona: "admin" }, SECRET);
    const r = verifyTicket(t, SECRET);
    expect(r.ok && r.payload.o).toBe("http://localhost:3000");
    expect(r.ok && r.payload.aud).toBe("devdoor:enter");
    const [v, body] = t.split(".");
    const other = JSON.parse(Buffer.from(body, "base64url").toString());
    other.aud = "something-else";
    const data = `${v}.${Buffer.from(JSON.stringify(other)).toString("base64url")}`;
    const sig = createHmac("sha256", SECRET).update(data).digest("base64url");
    expect(verifyTicket(`${data}.${sig}`, SECRET).ok).toBe(false);
  });

  it("refuses tickets in the old v1 format", () => {
    const t = mintTicket({ origin: ORIGIN, persona: "admin" }, SECRET).replace(/^v2\./, "v1.");
    expect(verifyTicket(t, SECRET).ok).toBe(false);
  });

  it("refuses garbage", () => {
    for (const g of ["", "v1", "v1.a.b", "v2.a.b", "a.b.c.d"]) expect(verifyTicket(g, SECRET).ok).toBe(false);
  });

  it("lets each nonce be used once", () => {
    const store = new NonceStore();
    const exp = Math.floor(Date.now() / 1000) + 60;
    expect(store.claim("n1", exp)).toBe(true);
    expect(store.claim("n1", exp)).toBe(false);
    expect(store.claim("n2", exp)).toBe(true);
  });
});
