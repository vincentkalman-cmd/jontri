/** Save a client's AI answering schedule and point their Vapi number at the right place. Server only. */
import { getSupabaseAdmin } from "@/lib/supabase";
import { validateSchedule, readSchedule, appendHistory, scheduleSummary, routingNeeded, type VoiceSchedule } from "@/lib/voice-schedule";
import { resolveVapiKey, inboundServerUrl, phoneRoutingPatch, applyPhoneRouting } from "@/lib/vapi";
import { inboundSecret } from "@/lib/inbound-secret";

type Result = {
  status: 200 | 400 | 404 | 500 | 502;
  body: { schedule?: VoiceSchedule; error?: string; routing?: "applied" | "not-needed" | "failed" };
};

/** Point the client's Vapi number at the AI (24/7) or at our inbound route (scheduled). */
export async function applyScheduleRouting(
  slug: string,
  voice: Record<string, unknown>,
  schedule: Pick<VoiceSchedule, "mode">,
  origin: string,
): Promise<{ ok: true; routing: "applied" | "not-needed" } | { ok: false; error: string }> {
  const ids = routingNeeded(voice);
  if (!ids) return { ok: true, routing: "not-needed" };
  const apiKey = resolveVapiKey(voice);
  const key = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD || "";
  if (!apiKey) return { ok: false, error: "VAPI_API_KEY isn't set." };
  if (!key && schedule.mode !== "always") return { ok: false, error: "JWT_SECRET isn't set, so calls can't be verified." };
  const patch = phoneRoutingPatch(schedule.mode, ids.assistantId, inboundServerUrl(origin, slug, ids.assistantId), key ? inboundSecret(key) : "");
  const r = await applyPhoneRouting(apiKey, ids.phoneNumberId, patch);
  return r.ok ? { ok: true, routing: "applied" } : { ok: false, error: r.error };
}

export async function saveSchedule(slug: string, raw: unknown, by: "owner" | "client", origin: string): Promise<Result> {
  const v = validateSchedule(raw);
  if (!v.ok) return { status: 400, body: { error: v.error } };

  const supabase = getSupabaseAdmin();
  // Re-read right before writing so other config changes made meanwhile are kept.
  const { data: row, error: readError } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  if (readError) return { status: 500, body: { error: "Couldn't load the client's settings." } };
  if (!row) return { status: 404, body: { error: "Client not found" } };
  const config = (row.config || {}) as Record<string, unknown>;
  const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
  const previous = readSchedule(voice.schedule);
  const schedule: VoiceSchedule = {
    ...v.schedule,
    history: appendHistory(previous?.history || [], { at: new Date().toISOString(), by, summary: scheduleSummary(v.schedule) }),
  };
  config["voice-agent"] = { ...voice, schedule };
  const { error } = await supabase.from("client_configs").upsert({ slug, config, updated_at: new Date().toISOString() });
  if (error) return { status: 500, body: { error: "Couldn't save the schedule. Try again." } };

  const routed = await applyScheduleRouting(slug, voice, schedule, origin);
  if (!routed.ok) {
    console.error(`schedule routing failed for ${slug}:`, routed.error);
    return { status: 502, body: { schedule, routing: "failed", error: "Saved, but the phone line didn't update. Press Save again to retry." } };
  }

  // Two saves at once can PATCH Vapi in the opposite order to their database writes.
  // Re-read: if the stored schedule now wants the other routing, apply that so Vapi matches the database.
  if (routed.routing === "applied") {
    const { data: after } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
    const afterVoice = (((after?.config || {}) as Record<string, unknown>)["voice-agent"] || {}) as Record<string, unknown>;
    const stored = readSchedule(afterVoice.schedule);
    if (stored && (stored.mode === "always") !== (schedule.mode === "always")) {
      const again = await applyScheduleRouting(slug, afterVoice, stored, origin);
      if (!again.ok) console.error(`schedule re-sync failed for ${slug}:`, again.error);
    }
  }
  return { status: 200, body: { schedule, routing: routed.routing } };
}
