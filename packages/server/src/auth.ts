import crypto from "node:crypto";

/**
 * Minimal, dependency-free JWT (HS256) for room access control.
 *
 * A token carries the user's identity and which rooms they may access, at what
 * role. Tokens are signed with a shared secret using HMAC-SHA256 — the same
 * scheme as a standard `alg: "HS256"` JWT, implemented here with Node's crypto
 * so the project pulls in no auth library.
 *
 * In production, tokens are minted server-side after the user logs in (see
 * `mint-token.ts`); the sync server only ever *verifies* them.
 */

export type Role = "read" | "write";

export interface AccessClaims {
  /** Subject — a stable user id. */
  sub: string;
  /** Display name shown to collaborators. */
  name: string;
  /** Room grants: "*" for all rooms (write), or a per-room role map. */
  rooms: "*" | Record<string, Role>;
  /** Issued-at / expiry (seconds since epoch). Set by `signToken`. */
  iat?: number;
  exp?: number;
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function hmac(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

/** Sign an access token valid for `ttlSeconds` (default 1 hour). */
export function signToken(
  claims: AccessClaims,
  secret: string,
  ttlSeconds = 3600,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload: AccessClaims = { ...claims, iat: now, exp: now + ttlSeconds };
  const data = `${base64urlJson(header)}.${base64urlJson(payload)}`;
  return `${data}.${hmac(data, secret)}`;
}

/** Verify a token's signature and expiry, returning its claims or throwing. */
export function verifyToken(token: string, secret: string): AccessClaims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const [headerB64, payloadB64, signature] = parts as [string, string, string];

  const expected = hmac(`${headerB64}.${payloadB64}`, secret);
  const given = Buffer.from(signature);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    throw new Error("invalid signature");
  }

  const payload = JSON.parse(
    Buffer.from(payloadB64, "base64url").toString("utf8"),
  ) as AccessClaims;

  if (payload.exp !== undefined && Math.floor(Date.now() / 1000) > payload.exp) {
    throw new Error("token expired");
  }
  return payload;
}

/** The role a set of claims grants for `room`, or null if no access. */
export function roleForRoom(claims: AccessClaims, room: string): Role | null {
  if (claims.rooms === "*") return "write";
  return claims.rooms[room] ?? null;
}
