import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { connectDomain, removeSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;

async function slugFor(token: string): Promise<string | null> {
  if (!isPortalTokenFormat(token)) return null;
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("portal_token", token).maybeSingle();
  return (data?.slug as string) || null;
}

// POST /api/portal/<token>/domain {domain} — client connects their own domain.
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const slug = await slugFor((await params).token);
  if (!slug) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  const r = await connectDomain(slug, String(body?.domain || ""), { owner: false, origin: process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}

// DELETE — client removes a domain that isn't live yet.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const slug = await slugFor((await params).token);
  if (!slug) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const r = await removeSiteDomain(slug, { owner: false });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}
