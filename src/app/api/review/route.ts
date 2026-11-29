import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { draftCards, type Svc } from "@/lib/review";
import { buildServiceViews } from "@/lib/portal-view";
import { alertCards } from "@/lib/weekly-audit";

export const dynamic = "force-dynamic";

// GET /api/review — every draft waiting on the owner, with what the client would see (admin only, via middleware).
export async function GET(request: NextRequest) {
  const sb = getSupabaseAdmin();
  const { data: clients, error } = await sb.from("clients").select("slug, name, services");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cards = draftCards((clients || []) as { slug: string; name: string; services: Record<string, Svc> }[]);
  // Weekly audit problems: summaries held until Vince rechecks or sends anyway.
  // Recent weeks of every status, so a newer healthy week supersedes an older alert.
  const since = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const { data: auditRows } = await sb.from("weekly_audits").select("slug, week_start, status, resolved_at, checks").gte("week_start", since);
  const names = Object.fromEntries((clients || []).map((c) => [c.slug as string, c.name as string]));
  const alerts = alertCards((auditRows || []) as Parameters<typeof alertCards>[0], names);
  if (!cards.length) return NextResponse.json({ cards: [], alerts });

  const slugs = [...new Set(cards.map((c) => c.slug))];
  const { data: cfgs } = await sb.from("client_configs").select("slug, config").in("slug", slugs);
  const cfgBySlug = new Map((cfgs || []).map((r) => [r.slug as string, (r.config || {}) as Record<string, unknown>]));
  const svcBySlug = new Map((clients || []).map((c) => [c.slug as string, (c.services || {}) as Record<string, Svc>]));
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;

  return NextResponse.json({
    alerts,
    cards: cards.map((card) => {
      const config = cfgBySlug.get(card.slug) || {};
      const views = buildServiceViews({ [card.service]: svcBySlug.get(card.slug)?.[card.service] || {} } as never, config, card.slug, origin, Date.now(), { includeDrafts: true });
      const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
      const assistantId = card.service === "voice-agent" && typeof voice.assistantId === "string" ? voice.assistantId : undefined;
      return { ...card, view: views[card.service], assistantId, voiceTestable: Boolean(assistantId) && !(typeof voice.vapiApiKey === "string" && voice.vapiApiKey.trim()) };
    }),
  });
}
