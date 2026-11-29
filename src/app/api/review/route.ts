import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { draftCards, type Svc } from "@/lib/review";
import { buildServiceViews } from "@/lib/portal-view";

export const dynamic = "force-dynamic";

// GET /api/review — every draft waiting on the owner, with what the client would see (admin only, via middleware).
export async function GET(request: NextRequest) {
  const sb = getSupabaseAdmin();
  const { data: clients, error } = await sb.from("clients").select("slug, name, services");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cards = draftCards((clients || []) as { slug: string; name: string; services: Record<string, Svc> }[]);
  if (!cards.length) return NextResponse.json({ cards: [] });

  const slugs = [...new Set(cards.map((c) => c.slug))];
  const { data: cfgs } = await sb.from("client_configs").select("slug, config").in("slug", slugs);
  const cfgBySlug = new Map((cfgs || []).map((r) => [r.slug as string, (r.config || {}) as Record<string, unknown>]));
  const svcBySlug = new Map((clients || []).map((c) => [c.slug as string, (c.services || {}) as Record<string, Svc>]));
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;

  return NextResponse.json({
    cards: cards.map((card) => {
      const config = cfgBySlug.get(card.slug) || {};
      const views = buildServiceViews({ [card.service]: svcBySlug.get(card.slug)?.[card.service] || {} } as never, config, card.slug, origin, Date.now(), { includeDrafts: true });
      const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
      const assistantId = card.service === "voice-agent" && typeof voice.assistantId === "string" ? voice.assistantId : undefined;
      return { ...card, view: views[card.service], assistantId, voiceTestable: Boolean(assistantId) && !(typeof voice.vapiApiKey === "string" && voice.vapiApiKey.trim()) };
    }),
  });
}
