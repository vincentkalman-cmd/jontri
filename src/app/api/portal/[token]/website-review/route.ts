import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mailer";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { appendInstruction, type Svc } from "@/lib/review";
import { ownerSiteApprovedEmail, ownerSiteChangesEmail } from "@/lib/lifecycle-emails";
import { runClientSetup } from "@/lib/client-setup";
import { goLive } from "@/lib/site-live";

export const maxDuration = 300;

// POST /api/portal/<token>/website-review — client approves the previewed site or asks for changes (which go back to Vince first).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== "approve" && action !== "changes") return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, services").eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: site } = await sb.from("sites").select("status, instructions, client_notes").eq("slug", client.slug).maybeSingle();
  if (!site || site.status !== "client_review") return NextResponse.json({ error: "There's nothing waiting for your approval right now." }, { status: 409 });
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const now = new Date().toISOString();

  if (action === "approve") {
    await sb.from("sites").update({ status: "client_approved", updated_at: now }).eq("slug", client.slug).eq("status", "client_review");
    if (owner) await sendMail({ to: owner, ...ownerSiteApprovedEmail({ business: client.name, dashboardUrl: `${origin}/dashboard` }) });
    // Live on the free subdomain right away (or the client's domain if it's already connected).
    after(async () => {
      await goLive(client.slug, origin);
    });
    return NextResponse.json({ siteStatus: "client_approved" });
  }

  const r = appendInstruction(site.instructions, body?.note);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  const notes = Array.isArray(site.client_notes) ? site.client_notes : [];
  await sb.from("sites").update({ status: "changes", instructions: r.value, client_notes: [...notes, { note: String(body.note).trim().slice(0, 1000), at: now }].slice(-20), updated_at: now }).eq("slug", client.slug);
  const services = (client.services || {}) as Record<string, Svc>;
  if (services.website) await sb.from("clients").update({ services: { ...services, website: { ...services.website, review: "changes" } } }).eq("slug", client.slug);
  if (owner) await sendMail({ to: owner, ...ownerSiteChangesEmail({ business: client.name, note: String(body.note).trim(), dashboardUrl: `${origin}/dashboard?view=review` }) });
  after(async () => {
    const res = await runClientSetup(client.slug, origin, { services: ["website"] });
    if (!res.ok) console.error(`website changes rebuild ${client.slug}:`, res.error);
  });
  return NextResponse.json({ siteStatus: "changes" }, { status: 202 });
}
