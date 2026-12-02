import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { connectDomain, removeSiteDomain, siteDomainView } from "@/lib/site-domain-actions";

export const maxDuration = 60;
const origin = (r: NextRequest) => process.env.NEXT_PUBLIC_SITE_URL || r.nextUrl.origin;

// GET /api/clients/<slug>/domain — domain view plus the latest website messages (owner only, via middleware).
export async function GET(_r: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const view = await siteDomainView(slug);
  const { data: leads } = await getSupabaseAdmin()
    .from("site_leads")
    .select("id, name, email, phone, message, created_at")
    .eq("slug", slug)
    .order("created_at", { ascending: false })
    .limit(20);
  return NextResponse.json({ view, leads: leads || [] });
}

// POST {domain} — owner connects or changes the client's domain (any time).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const body = await request.json().catch(() => ({}));
  const r = await connectDomain((await params).slug, String(body?.domain || ""), { owner: true, origin: origin(request) });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}

// DELETE — owner removes the domain (a live site falls back to its subdomain, if any).
export async function DELETE(_r: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const r = await removeSiteDomain((await params).slug, { owner: true });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}
