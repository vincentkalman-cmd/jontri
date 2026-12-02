import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { checkSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;

// POST /api/portal/<token>/domain/check — "Check now" (once per 10 seconds).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 1, windowMs: 10_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("portal_token", token).maybeSingle();
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const view = await checkSiteDomain(data.slug as string, process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin);
  return view ? NextResponse.json({ view }) : NextResponse.json({ error: "No website yet." }, { status: 404 });
}
