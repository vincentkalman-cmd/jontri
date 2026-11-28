import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { saveSchedule } from "@/lib/schedule-store";

// PUT /api/portal/<token>/schedule — client saves their AI answering schedule from the private portal.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: client } = await getSupabaseAdmin().from("clients").select("slug, services").eq("portal_token", token).maybeSingle();
  if (!client || !client.services?.["voice-agent"]) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const raw = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await saveSchedule(client.slug, raw, "client", origin);
  return NextResponse.json(r.body, { status: r.status });
}
