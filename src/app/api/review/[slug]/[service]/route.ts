import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { REVIEW_SERVICES, reviewState, stageAfterApproval, appendInstruction, markRebuildFailed, type Svc } from "@/lib/review";
import { clientServiceReadyEmail, clientReadyForReviewEmail } from "@/lib/lifecycle-emails";
import { runClientSetup } from "@/lib/client-setup";

export const maxDuration = 300;

// POST /api/review/<slug>/<service> — approve a draft, or send it back with a note (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; service: string }> }) {
  const { slug, service } = await params;
  if (!(REVIEW_SERVICES as readonly string[]).includes(service)) return NextResponse.json({ error: "Unknown service" }, { status: 400 });
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== "approve" && action !== "changes" && action !== "rebuild") return NextResponse.json({ error: "Invalid action" }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, stage, services, contact_name, contact_email, portal_token").eq("slug", slug).maybeSingle();
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });
  const services = (client.services || {}) as Record<string, Svc>;
  const svc = services[service];
  if (!svc) return NextResponse.json({ error: "This client doesn't have that service." }, { status: 404 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const now = new Date().toISOString();

  if (action === "approve") {
    if (reviewState(svc) !== "draft" || svc.status !== "active") {
      return NextResponse.json({ error: "This was rebuilt or isn't ready. Refresh to see the latest draft." }, { status: 409 });
    }
    const nextServices = { ...services, [service]: { ...svc, review: "approved", reviewed_at: now } };
    const nextStage = stageAfterApproval(nextServices, client.stage);
    const { error } = await sb.from("clients").update({ services: nextServices, ...(nextStage !== client.stage ? { stage: nextStage } : {}) }).eq("slug", slug);
    if (error) return NextResponse.json({ error: `Couldn't save: ${error.message}` }, { status: 500 });
    if (service === "website") {
      // Vince approved this build: the client now previews exactly this version.
      const { data: site } = await sb.from("sites").select("draft_version").eq("slug", slug).maybeSingle();
      await sb.from("sites").update({ status: "client_review", approved_version: site?.draft_version ?? null, updated_at: now }).eq("slug", slug);
    }
    let emailed = false;
    if (client.contact_email) {
      const link = portalUrl(origin, client.portal_token);
      emailed = await sendMail({ to: client.contact_email, ...clientServiceReadyEmail({ contactName: client.contact_name || "", business: client.name, serviceKey: service, portalUrl: link }) });
      if (nextStage === "review") {
        await sendMail({ to: client.contact_email, ...clientReadyForReviewEmail({ contactName: client.contact_name || "there", businessName: client.name, portalUrl: link }) });
      }
    }
    return NextResponse.json({ stage: nextStage, emailed });
  }

  // changes / rebuild: save the note (changes only), mark rebuilding, rebuild in the background.
  if (action === "changes" && service === "website") {
    // Website notes live on the site itself and feed every page prompt.
    const { data: site } = await sb.from("sites").select("instructions").eq("slug", slug).maybeSingle();
    const r = appendInstruction(site?.instructions, body?.note);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const { error: siteError } = await sb.from("sites").update({ instructions: r.value, updated_at: now }).eq("slug", slug);
    if (siteError) return NextResponse.json({ error: `Couldn't save the note: ${siteError.message}` }, { status: 500 });
  } else if (action === "changes") {
    const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", slug).maybeSingle();
    const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
    const cur = config[service] || {};
    const r = appendInstruction(cur.ownerInstructions, body?.note);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const { error: cfgError } = await sb.from("client_configs").upsert({ slug, config: { ...config, [service]: { ...cur, ownerInstructions: r.value } }, updated_at: now });
    if (cfgError) return NextResponse.json({ error: `Couldn't save the note: ${cfgError.message}` }, { status: 500 });
  }
  const { error } = await sb.from("clients").update({ services: { ...services, [service]: { ...svc, review: "changes" } } }).eq("slug", slug);
  if (error) return NextResponse.json({ error: `Couldn't save: ${error.message}` }, { status: 500 });
  after(async () => {
    const r = await runClientSetup(slug, origin, { services: [service] });
    if (r.ok) return;
    console.error(`review rebuild ${slug}/${service}:`, r.error);
    // Don't leave the card on "Rebuilding…" forever: show it as failed, with Rebuild.
    const { data: fresh } = await sb.from("clients").select("services").eq("slug", slug).maybeSingle();
    if (fresh) await sb.from("clients").update({ services: markRebuildFailed((fresh.services || {}) as Record<string, Svc>, service, r.error, new Date().toISOString()) }).eq("slug", slug);
  });
  return NextResponse.json({ rebuilding: true }, { status: 202 });
}
