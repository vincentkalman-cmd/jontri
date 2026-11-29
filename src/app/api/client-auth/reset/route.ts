import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ratelimit";
import { validatePassword } from "@/lib/client-auth";
import { consumeToken, setPassword, nextFor, sessionSecret, sessionValue, SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";

// POST /api/client-auth/reset — one-time link + new password; signs the client in.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  if (!sessionSecret()) return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
  const body = await request.json().catch(() => null);
  const pw = validatePassword(body?.password);
  if (!pw.ok) return NextResponse.json({ error: pw.error }, { status: 400 });
  const t = await consumeToken(typeof body?.token === "string" ? body.token : "");
  if (!t) return NextResponse.json({ error: "This link has expired. Request a new one." }, { status: 400 });
  const v = await setPassword(t.email, pw.value);
  const next = (await nextFor(t.email)) || "/sign-in";
  const res = NextResponse.json({ next });
  res.cookies.set(SESSION_COOKIE, sessionValue(t.email, v), cookieOptions());
  return res;
}
