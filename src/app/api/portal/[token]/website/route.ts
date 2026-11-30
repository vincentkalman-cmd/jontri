import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { normalizeUserUrl } from "@/lib/safe-fetch";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { missingWebsiteServices, REVIEW_SERVICES, type Svc } from "@/lib/review";
import { runClientSetup } from "@/lib/client-setup";

export const maxDuration = 300;

// POST /api/portal/<token>/website — client adds a missing website; rebuild what was waiting on it (as drafts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const url = normalizeUserUrl(typeof body?.website === "string" ? body.website.slice(0, 300) : "");
  if (!url) return NextResponse.json({ error: "Please enter a valid website address." }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, services").eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const waiting = missingWebsiteServices((client.services || {}) as Record<string, Svc>);
  if (!waiting.length) return NextResponse.json({ error: "We already have your website." }, { status: 409 });

  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", client.slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
  const website = url.href;
  const next: Record<string, unknown> = { ...config };
  for (const key of REVIEW_SERVICES) if (config[key]) next[key] = { ...config[key], websiteUrl: website };
  const { error } = await sb.from("client_configs").upsert({ slug: client.slug, config: next, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: "Couldn't save your website. Please try again." }, { status: 500 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  after(async () => {
    const r = await runClientSetup(client.slug, origin, { services: waiting });
    if (!r.ok) console.error(`website rebuild ${client.slug}:`, r.error);
  });
  return NextResponse.json({ rebuilding: waiting }, { status: 202 });
}
