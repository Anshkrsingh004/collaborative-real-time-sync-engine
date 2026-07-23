import { describe, it, expect } from "vitest";
import { signToken, verifyToken, roleForRoom } from "./auth.js";

const SECRET = "test-secret-please-change";

describe("auth tokens", () => {
  it("round-trips a valid token", () => {
    const token = signToken(
      { sub: "u1", name: "Ada", rooms: { demo: "write" } },
      SECRET,
    );
    const claims = verifyToken(token, SECRET);
    expect(claims.sub).toBe("u1");
    expect(claims.name).toBe("Ada");
    expect(claims.exp).toBeGreaterThan(claims.iat!);
  });

  it("rejects a token signed with a different secret", () => {
    const token = signToken({ sub: "u1", name: "Ada", rooms: "*" }, SECRET);
    expect(() => verifyToken(token, "wrong-secret")).toThrow(/signature/);
  });

  it("rejects a tampered payload", () => {
    const token = signToken(
      { sub: "u1", name: "Ada", rooms: { demo: "read" } },
      SECRET,
    );
    const [h, , s] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ sub: "u1", name: "Ada", rooms: { demo: "write" } }),
    ).toString("base64url");
    expect(() => verifyToken(`${h}.${forged}.${s}`, SECRET)).toThrow();
  });

  it("rejects an expired token", () => {
    const token = signToken({ sub: "u1", name: "Ada", rooms: "*" }, SECRET, -10);
    expect(() => verifyToken(token, SECRET)).toThrow(/expired/);
  });

  it("resolves per-room roles", () => {
    const claims = {
      sub: "u1",
      name: "Ada",
      rooms: { alpha: "write", beta: "read" } as const,
    };
    expect(roleForRoom(claims, "alpha")).toBe("write");
    expect(roleForRoom(claims, "beta")).toBe("read");
    expect(roleForRoom(claims, "gamma")).toBeNull();
  });

  it("grants write everywhere with a wildcard", () => {
    const claims = { sub: "u1", name: "Ada", rooms: "*" as const };
    expect(roleForRoom(claims, "anything")).toBe("write");
  });
});
