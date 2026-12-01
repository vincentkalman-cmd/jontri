import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { workerRows, workforceSummary, nextAuditAt } from "@/lib/workforce";
import { conversationsThisWeek, type HomeClient, type AuditRow } from "@/lib/dashboard-home";

export const dynamic = "force-dynamic";

// GET /api/dashboard/workforce — every AI worker and its latest weekly check (owner only, via middleware).
export async function GET() {
  const sb = getSupabaseAdmin();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [clientsQ, auditsQ, chatsQ] = await Promise.all([
    sb.from("clients").select("slug, name, stage, billing_status, created_at, services"),
    sb.from("weekly_audits").select("slug, week_start, checks").gte("week_start", since35),
    sb.from("chat_events").select("id", { count: "exact", head: true }).eq("kind", "conversation").gte("created_at", since7),
  ]);
  if (clientsQ.error) return NextResponse.json({ error: "Couldn't load clients" }, { status: 500 });
  const audits = (auditsQ.data || []) as AuditRow[];
  const rows = workerRows((clientsQ.data || []) as HomeClient[], audits);
  return NextResponse.json({ rows, summary: workforceSummary(rows), conversations: conversationsThisWeek(chatsQ.count || 0, audits), nextAudit: nextAuditAt(Date.now()) });
}
