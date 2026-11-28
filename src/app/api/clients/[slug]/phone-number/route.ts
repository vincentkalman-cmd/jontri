import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { resolveVapiKey, buyPhoneNumber, getPhoneNumber, phoneNumberPlan, pickAreaCode, areaCodeSuggestions } from "@/lib/vapi";
import { toggleChecklistItem, type ChecklistItem } from "@/lib/lifecycle";
import { readSchedule } from "@/lib/voice-schedule";
import { applyScheduleRouting } from "@/lib/schedule-store";

async function saveNumber(slug: string, id: string, number: string, boughtAt?: string) {
  // Re-read just before writing so other config changes made meanwhile are kept.
  const supabase = getSupabaseAdmin();
  const { data: cfgRow } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, unknown>;
  const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
  config["voice-agent"] = { ...voice, phoneNumberId: id, phoneNumber: number, ...(boughtAt ? { phoneNumberBoughtAt: boughtAt } : {}) };
  const { error } = await supabase.from("client_configs").upsert({ slug, config, updated_at: new Date().toISOString() });
  return error;
}

/** Tick "Get a phone number" on the client's checklist. Best effort: a failure here never fails the purchase. */
async function tickNumberItem(slug: string) {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from("clients").select("checklist").eq("slug", slug).maybeSingle();
  const list = (Array.isArray(data?.checklist) ? data.checklist : []) as ChecklistItem[];
  if (!list.some((i) => i.id === "voice-number" && !i.done)) return;
  const { error } = await supabase.from("clients").update({ checklist: toggleChecklistItem(list, "voice-number", true) }).eq("slug", slug);
  if (error) console.error("phone-number: checklist tick failed:", error.message);
}

// POST /api/clients/<slug>/phone-number — buy a Vapi number for the client's assistant, or
// fetch the digits of one already bought. Never buys a second number (admin only).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => ({}));
  const typedAreaCode = typeof body.areaCode === "string" ? body.areaCode : undefined;

  const supabase = getSupabaseAdmin();
  const { data: client } = await supabase.from("clients").select("name, contact_phone").eq("slug", slug).maybeSingle();
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });
  const { data: cfgRow } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const voice = ((cfgRow?.config || {})["voice-agent"] || {}) as Record<string, unknown>;

  const plan = phoneNumberPlan(voice);
  if (plan.action === "existing") return NextResponse.json({ phoneNumber: plan.number });
  if (plan.action === "error") return NextResponse.json({ error: plan.error }, { status: 400 });

  const apiKey = resolveVapiKey(voice);
  if (!apiKey) return NextResponse.json({ error: "VAPI_API_KEY isn't set in Vercel yet." }, { status: 400 });

  const r = plan.action === "refresh" ? await getPhoneNumber(apiKey, plan.id) : await buyPhoneNumber(apiKey, plan.assistantId, { areaCode: pickAreaCode(typedAreaCode, client.contact_phone), name: client.name });
  if (!r.ok) {
    // Our own area-code checks are input problems (400); anything else came back from Vapi (502).
    const ours = /^(Enter a 3-digit area code|Area code must)/.test(r.error);
    return NextResponse.json(
      { error: ours ? r.error : `Vapi: ${r.error}`, suggestions: areaCodeSuggestions(r.error) },
      { status: ours ? 400 : 502 },
    );
  }

  const saveError = await saveNumber(slug, r.id, r.number, plan.action === "buy" ? new Date().toISOString() : undefined);
  if (saveError) {
    return NextResponse.json({ error: `Vapi created number ${r.number || r.id} (id ${r.id}) but saving failed: ${saveError.message}. Don't buy again — add it in Supabase or retry.` }, { status: 500 });
  }
  await tickNumberItem(slug);
  // A schedule saved before the number existed takes effect now (buying attaches the assistant directly).
  if (plan.action === "buy") {
    const schedule = readSchedule(voice.schedule);
    if (schedule && schedule.mode !== "always") {
      const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
      const routed = await applyScheduleRouting(slug, { ...voice, phoneNumberId: r.id }, schedule, origin);
      if (!routed.ok) console.error(`phone-number: schedule routing failed for ${slug}:`, routed.error);
    }
  }
  return NextResponse.json({ phoneNumber: r.number || "Vapi is still assigning the number. Click again in a minute.", activating: plan.action === "buy" });
}
