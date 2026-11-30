import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mailer";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { isVisibleToClient, type Svc } from "@/lib/review";
import { ownerPhoneChoiceEmail } from "@/lib/lifecycle-emails";

// POST /api/portal/<token>/phone-choice — client picks how calls reach their AI receptionist. Nothing is bought here.
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const choice = body?.choice;
  if (choice !== "keep" && choice !== "new") return NextResponse.json({ error: "Pick one of the two options." }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, services").eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const voiceSvc = (client.services || {})["voice-agent"] as Svc | undefined;
  if (!voiceSvc || !isVisibleToClient(voiceSvc)) return NextResponse.json({ error: "Your AI receptionist isn't ready yet." }, { status: 409 });
  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", client.slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
  const voice = config["voice-agent"] || {};
  if (typeof voice.phoneNumber === "string" && voice.phoneNumber) return NextResponse.json({ error: "Your AI number is already set up. Reply to any Jontri email to change it." }, { status: 409 });

  const now = new Date().toISOString();
  const { error } = await sb.from("client_configs").upsert({ slug: client.slug, config: { ...config, "voice-agent": { ...voice, phoneChoice: choice, phoneChoiceAt: now } }, updated_at: now });
  if (error) return NextResponse.json({ error: "Couldn't save your choice. Please try again." }, { status: 500 });
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  if (owner) await sendMail({ to: owner, ...ownerPhoneChoiceEmail({ business: client.name, choice, dashboardUrl: `${origin}/dashboard` }) });
  return NextResponse.json({ choice });
}
