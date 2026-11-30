import { getSupabaseAdmin } from "@/lib/supabase";
import { ilikeExact, normalizeLoginEmail } from "@/lib/client-login";
import { hashPassword, readSession, signSession, afterFailure, afterSuccess, newLoginToken, hashToken } from "@/lib/client-auth";

export const SESSION_COOKIE = "jontri_client";
const SESSION_MS = 90 * 86_400_000;

export function sessionSecret(): string {
  return process.env.CLIENT_SESSION_SECRET || process.env.JWT_SECRET || "";
}

export function cookieOptions() {
  return { httpOnly: true as const, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" as const, maxAge: SESSION_MS / 1000 };
}

export type Account = { email: string; password_hash: string | null; session_version: number; failed_count: number; locked_until: string | null };

export async function getAccount(email: string): Promise<Account | null> {
  const { data, error } = await getSupabaseAdmin().from("client_accounts").select("email, password_hash, session_version, failed_count, locked_until").eq("email", email).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Account) || null;
}

/** Store a new password; bumps the session version so every other device is signed out. */
export async function setPassword(email: string, pw: string): Promise<number> {
  const existing = await getAccount(email);
  const v = (existing?.session_version || 0) + 1;
  const now = new Date().toISOString();
  const { error } = await getSupabaseAdmin()
    .from("client_accounts")
    .upsert({ email, password_hash: await hashPassword(pw), session_version: v, password_set_at: now, updated_at: now, ...afterSuccess() });
  if (error) throw new Error(error.message);
  return v;
}

export async function recordFailure(email: string, row: Account): Promise<void> {
  await getSupabaseAdmin().from("client_accounts").update({ ...afterFailure(row, Date.now()), updated_at: new Date().toISOString() }).eq("email", email);
}

export async function recordSuccess(email: string): Promise<void> {
  await getSupabaseAdmin().from("client_accounts").update({ ...afterSuccess(), updated_at: new Date().toISOString() }).eq("email", email);
}

export async function businessesFor(email: string): Promise<{ name: string; portal_token: string }[]> {
  // Never look up anything that isn't a plain email: * and % would match other clients.
  if (normalizeLoginEmail(email) !== email) return [];
  const { data } = await getSupabaseAdmin().from("clients").select("name, portal_token").ilike("contact_email", ilikeExact(email)).not("portal_token", "is", null).order("name");
  return (data || []) as { name: string; portal_token: string }[];
}

/** Where a signed-in client should land: their one portal, the chooser, or nowhere. */
export async function nextFor(email: string): Promise<string | null> {
  const list = await businessesFor(email);
  if (!list.length) return null;
  return list.length === 1 ? `/p/${list[0].portal_token}` : "/portal";
}

export function sessionValue(email: string, v: number): string {
  return signSession({ email, v, exp: Date.now() + SESSION_MS }, sessionSecret());
}

/** The signed-in client's email, if the cookie is valid and their password hasn't changed since. */
export async function currentSessionEmail(cookieValue: string | undefined): Promise<string | null> {
  const s = readSession(cookieValue, sessionSecret(), Date.now());
  if (!s) return null;
  const acc = await getAccount(s.email).catch(() => null);
  return acc && acc.password_hash && acc.session_version === s.v ? s.email : null;
}

export async function issueToken(email: string, purpose: "set" | "reset"): Promise<string> {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  await sb.from("login_tokens").update({ used_at: now }).eq("email", email).is("used_at", null);
  const { token, tokenHash } = newLoginToken();
  const { error } = await sb.from("login_tokens").insert({ token_hash: tokenHash, email, purpose, expires_at: new Date(Date.now() + 60 * 60_000).toISOString() });
  if (error) throw new Error(error.message);
  return token;
}

/** Single use: marks the token used only if it's unused and unexpired. */
export async function consumeToken(token: string): Promise<{ email: string; purpose: string } | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const now = new Date().toISOString();
  const { data } = await getSupabaseAdmin()
    .from("login_tokens")
    .update({ used_at: now })
    .eq("token_hash", hashToken(token))
    .is("used_at", null)
    .gt("expires_at", now)
    .select("email, purpose")
    .maybeSingle();
  return (data as { email: string; purpose: string }) || null;
}
