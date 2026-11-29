import { NextRequest, NextResponse } from "next/server";
import { currentSessionEmail, nextFor, SESSION_COOKIE } from "@/lib/client-accounts";

export const dynamic = "force-dynamic";

// GET /api/client-auth/me — where a signed-in client should go (401 when not signed in).
export async function GET(request: NextRequest) {
  const email = await currentSessionEmail(request.cookies.get(SESSION_COOKIE)?.value);
  const next = email ? await nextFor(email) : null;
  return next ? NextResponse.json({ next }) : NextResponse.json({ error: "Not signed in" }, { status: 401 });
}
