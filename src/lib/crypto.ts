import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Short, URL-safe, sortable-enough ids with a type prefix, e.g. pass_3k9x... */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("base64url").replace(/[-_]/g, "x")}`;
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hmac(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Stateless signed tokens: base64url(JSON) "." HMAC. Each carries a purpose so a token minted
 * for one use (an upload) can never be replayed as another (a download).
 */
export function signToken(
  secret: string,
  purpose: string,
  claims: Record<string, unknown>,
): string {
  const body = Buffer.from(JSON.stringify({ ...claims, p: purpose })).toString("base64url");
  return `${body}.${hmac(secret, body)}`;
}

export function verifyToken<T extends { e: number }>(
  secret: string,
  purpose: string,
  token: string,
  now = Date.now(),
): T | null {
  if (token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (!safeEqual(hmac(secret, parts[0]), parts[1])) return null;
  let claims: T & { p?: string };
  try {
    claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (claims.p !== purpose || typeof claims.e !== "number" || now >= claims.e) return null;
  return claims;
}

/** Quotes a value for POSIX shells. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
