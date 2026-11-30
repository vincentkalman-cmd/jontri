/** Client sign-in primitives: scrypt passwords, signed session cookie, reset tokens, lockout. Pure — node:crypto only. */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const N = 16384, R = 8, P = 1, KEYLEN = 64;
const b64 = (b: Buffer) => b.toString("base64url");

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = scryptSync(pw, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${b64(salt)}$${b64(key)}`;
}

export async function verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  if (typeof pw !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || n > 1 << 17) return false;
  try {
    const want = Buffer.from(parts[5], "base64url");
    if (want.length < 16) return false;
    const got = scryptSync(pw, Buffer.from(parts[4], "base64url"), want.length, { N: n, r, p });
    return timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

/** Verified against when an email has no password, so unknown and wrong cost the same time. */
const DUMMY_SALT = Buffer.alloc(16, 1);
export const DUMMY_HASH = `scrypt$${N}$${R}$${P}$${b64(DUMMY_SALT)}$${b64(scryptSync("jontri-dummy-password", DUMMY_SALT, KEYLEN, { N, r: R, p: P }))}`;

export function validatePassword(pw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof pw !== "string" || pw.length < 8) return { ok: false, error: "Use at least 8 characters." };
  if (pw.length > 200) return { ok: false, error: "That password is too long." };
  return { ok: true, value: pw };
}

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signSession(p: { email: string; v: number; exp: number }, secret: string): string {
  const body = b64(Buffer.from(JSON.stringify({ email: p.email, v: p.v, exp: p.exp })));
  return `${body}.${sign(body, secret)}`;
}

export function readSession(cookie: string | undefined, secret: string, nowMs: number): { email: string; v: number; exp: number } | null {
  if (!cookie || !secret) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof p.email !== "string" || typeof p.v !== "number" || typeof p.exp !== "number" || p.exp <= nowMs) return null;
    return { email: p.email, v: p.v, exp: p.exp };
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newLoginToken(rand: (n: number) => Buffer = randomBytes): { token: string; tokenHash: string } {
  const token = b64(rand(32));
  return { token, tokenHash: hashToken(token) };
}

const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;

export function lockoutState(row: { locked_until: string | null } | null, nowMs: number): { locked: boolean } {
  return { locked: Boolean(row?.locked_until && Date.parse(row.locked_until) > nowMs) };
}

export function afterFailure(row: { failed_count: number; locked_until: string | null }, nowMs: number): { failed_count: number; locked_until: string | null } {
  const count = (row.failed_count || 0) + 1;
  if (count >= LOCK_AFTER) return { failed_count: 0, locked_until: new Date(nowMs + LOCK_MS).toISOString() };
  return { failed_count: count, locked_until: row.locked_until };
}

export function afterSuccess(): { failed_count: number; locked_until: null } {
  return { failed_count: 0, locked_until: null };
}
