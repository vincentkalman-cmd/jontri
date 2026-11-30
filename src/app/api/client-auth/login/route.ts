import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ratelimit";
import { normalizeLoginEmail } from "@/lib/client-login";
import { verifyPassword, DUMMY_HASH, lockoutState } from "@/lib/client-auth";
import { getAccount, recordFailure, recordSuccess, nextFor, sessionSecret, sessionValue, SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";

const NO_MATCH = "That email and password don't match.";

// POST /api/client-auth/login — email + password; sets the 90-day client session.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  if (!sessionSecret()) return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
  const body = await request.json().catch(() => null);
  const email = normalizeLoginEmail(body?.email);
  const password = typeof body?.password === "string" ? body.password.slice(0, 200) : "";
  if (!email || !password) return NextResponse.json({ error: NO_MATCH }, { status: 401 });

  const acc = await getAccount(email).catch(() => null);
  if (acc && lockoutState(acc, Date.now()).locked) return NextResponse.json({ error: "Too many tries. Wait 15 minutes or reset your password." }, { status: 429 });
  const ok = await verifyPassword(password, acc?.password_hash || DUMMY_HASH);
  const next = ok && acc?.password_hash ? await nextFor(email) : null;
  if (!ok || !acc?.password_hash || !next) {
    if (acc) await recordFailure(email, acc);
    return NextResponse.json({ error: NO_MATCH }, { status: 401 });
  }
  await recordSuccess(email);
  const res = NextResponse.json({ next });
  res.cookies.set(SESSION_COOKIE, sessionValue(email, acc.session_version), cookieOptions());
  return res;
}
