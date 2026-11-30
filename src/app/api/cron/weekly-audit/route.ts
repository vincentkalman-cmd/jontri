import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { cronAuthorized } from "@/lib/cron-auth";
import { sendOwnerDigest } from "@/lib/weekly-audit-run";
import { weekStart } from "@/lib/weekly-audit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Monday: start one audit per live client (each in its own function), then email Vince the digest.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("stage", "live");
  const slugs = (data || []).map((c) => c.slug as string);
  const week = weekStart(Date.now());
  after(async () => {
    await Promise.allSettled(
      slugs.map((slug) =>
        fetch(`${origin}/api/cron/weekly-audit/${encodeURIComponent(slug)}`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(240_000) }).catch(() => null),
      ),
    );
    await sendOwnerDigest(week, origin, slugs);
  });
  return NextResponse.json({ started: slugs.length, week });
}
