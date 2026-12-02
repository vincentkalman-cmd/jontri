import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { loadBilling } from "@/lib/billing-fetch";
import { alertCards, type Check } from "@/lib/weekly-audit";
import { draftCards, type Svc } from "@/lib/review";
import { activeClients, needsAttention, recentActivity, conversationsThisWeek, type HomeClient, type AuditRow } from "@/lib/dashboard-home";

export const dynamic = "force-dynamic";

const fail = (e: unknown) => ({ ok: false as const, error: e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "couldn't load" });

// GET /api/dashboard/home — owner Home tiles (owner only, via middleware). Each block fails on its own.
export async function GET() {
  const sb = getSupabaseAdmin();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const since3d = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const [clientsQ, auditsQ, chatsQ, sitesQ, billing, formsQ, dnsQ] = await Promise.all([
    sb.from("clients").select("slug, name, stage, billing_status, created_at, services"),
    sb.from("weekly_audits").select("slug, week_start, status, resolved_at, checks").gte("week_start", since35),
    sb.from("chat_events").select("id", { count: "exact", head: true }).eq("kind", "conversation").gte("created_at", since7),
    sb.from("sites").select("slug, status, updated_at").eq("status", "client_approved"),
    loadBilling(),
    sb.from("site_leads").select("id", { count: "exact", head: true }).gte("created_at", since7),
    sb.from("sites").select("slug, domain").eq("domain_status", "pending").lt("domain_added_at", since3d),
  ]);
  const clients = (clientsQ.data || []) as HomeClient[];
  const audits = (auditsQ.data || []) as (AuditRow & { status: string; resolved_at: string | null })[];
  const names = Object.fromEntries(clients.map((c) => [c.slug, c.name]));
  const alerts = auditsQ.error ? [] : alertCards(audits as unknown as { slug: string; week_start: string; status: string; resolved_at: string | null; checks: Check[] }[], names);
  const reviewDrafts = () => draftCards(clients as unknown as { slug: string; name: string; services: Record<string, Svc> }[]).filter((c) => c.kind === "review").length;

  return NextResponse.json({
    clients: clientsQ.error ? fail(clientsQ.error) : { ok: true, data: activeClients(clients) },
    revenue: billing.ok
      ? { ok: true, data: { mrr: billing.stats.mrr, testMode: billing.testMode } }
      : billing.reason === "no_key"
        ? { ok: false, reason: "no_key" }
        : { ok: false, error: "couldn't load" },
    waiting: clientsQ.error || auditsQ.error ? fail(clientsQ.error || auditsQ.error) : { ok: true, data: reviewDrafts() + alerts.length },
    conversations: chatsQ.error || auditsQ.error ? fail(chatsQ.error || auditsQ.error) : { ok: true, data: conversationsThisWeek(chatsQ.count || 0, audits, formsQ.count || 0) },
    attention: clientsQ.error ? fail(clientsQ.error) : { ok: true, data: needsAttention(clients, alerts, (dnsQ.data || []).map((d) => ({ slug: d.slug as string, business: names[d.slug as string] || (d.slug as string), domain: d.domain as string }))) },
    activity: clientsQ.error
      ? fail(clientsQ.error)
      : { ok: true, data: recentActivity(clients, (sitesQ.data || []).map((s) => ({ slug: s.slug as string, at: s.updated_at as string }))) },
  });
}
