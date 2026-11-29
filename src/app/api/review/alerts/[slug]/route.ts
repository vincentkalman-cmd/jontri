import { NextRequest, NextResponse } from "next/server";
import { auditClient, sendHeldSummary } from "@/lib/weekly-audit-run";
import { weekStart } from "@/lib/weekly-audit";
import { getSupabaseAdmin } from "@/lib/supabase";

export const maxDuration = 300;

// POST /api/review/alerts/<slug> — recheck a client's weekly audit, or send the held summary anyway (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const week = typeof body?.weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.weekStart) ? body.weekStart : weekStart(Date.now());
  if (body?.action === "recheck") {
    const r = await auditClient(slug, origin, { send: true });
    return r ? NextResponse.json(r) : NextResponse.json({ error: "Client not found" }, { status: 404 });
  }
  if (body?.action === "send") {
    // A summary from an earlier week is stale: clear the alert instead of emailing old numbers.
    if (week !== weekStart(Date.now())) {
      await getSupabaseAdmin().from("weekly_audits").update({ resolved_at: new Date().toISOString() }).eq("slug", slug).eq("week_start", week);
      return NextResponse.json({ sent: false, stale: true });
    }
    const sent = await sendHeldSummary(slug, week, origin);
    return NextResponse.json({ sent });
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
