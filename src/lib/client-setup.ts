import { getSupabaseAdmin } from "@/lib/supabase";
import { provisionService, type ProvisionResult } from "@/lib/provision";
import { runSetupAll, mergeSetupResults } from "@/lib/setup-all";
import { isStage, stageAfterSetupAll, buildChecklist, type ChecklistItem } from "@/lib/lifecycle";
import { needsReroute } from "@/lib/voice-schedule";
import { applyScheduleRouting } from "@/lib/schedule-store";
import { stampDrafts, shouldAutoStart, stuckAutoStarts, draftCards, type Svc } from "@/lib/review";
import { sendMail } from "@/lib/mailer";
import { ownerDraftsReadyEmail } from "@/lib/lifecycle-emails";

type Result = { ok: true; stage: string; results: ProvisionResult[] } | { ok: false; status: number; error: string };

/** Provision a client's services (all, or a subset) as drafts for owner review. Shared by Set up all, payment, rebuilds and the cron. */
export async function runClientSetup(slug: string, origin: string, opts: { services?: string[] } = {}): Promise<Result> {
  const supabase = getSupabaseAdmin();
  const { data: client } = await supabase.from("clients").select("slug, services, stage").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, status: 404, error: "Client not found" };
  const { data: cfgRow } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const config: Record<string, Record<string, unknown>> = cfgRow?.config || {};

  const allKeys = Object.keys(client.services || {});
  const serviceKeys = opts.services ? opts.services.filter((s) => allKeys.includes(s)) : allKeys;
  if (serviceKeys.length === 0) return { ok: false, status: 400, error: "This client has no services yet." };

  const results = await runSetupAll(serviceKeys, config, (service, cfg) => provisionService(service, slug, cfg, origin));

  // Provisioning can take up to 2 minutes: re-read and merge so changes made meanwhile are kept.
  const now = new Date().toISOString();
  const [{ data: freshClient }, { data: freshCfg }] = await Promise.all([
    supabase.from("clients").select("services, stage, checklist").eq("slug", slug).maybeSingle(),
    supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle(),
  ]);
  if (!freshClient) return { ok: false, status: 404, error: "Client was removed during setup." };
  const merged = mergeSetupResults(freshCfg?.config || {}, freshClient.services || {}, results, now);
  const services = stampDrafts(merged.services as Record<string, Svc>, results.filter((r) => !r.keep).map((r) => r.service), now, String(freshClient.stage || ""));
  const existing: ChecklistItem[] = Array.isArray(freshClient.checklist) ? freshClient.checklist : [];
  const checklist = buildChecklist(allKeys, existing);

  const { error: cfgError } = await supabase.from("client_configs").upsert({ slug, config: merged.config, updated_at: now });
  const { error: clientError } = await supabase.from("clients").update({ services, checklist }).eq("slug", slug);
  if (cfgError || clientError) {
    const ids = results.filter((r) => r.assistantId).map((r) => `${r.service}: ${r.assistantId}`).join(", ");
    return { ok: false, status: 500, error: `Services were set up but saving failed (${(cfgError || clientError)?.message}).${ids ? ` Vapi assistant ${ids}.` : ""} Run Set up all again.` };
  }

  // A recreated assistant has a new id; scheduled numbers carry the id in their server URL, so re-point them.
  const prevVoice = (freshCfg?.config?.["voice-agent"] || {}) as Record<string, unknown>;
  const nextVoice = (merged.config["voice-agent"] || {}) as Record<string, unknown>;
  if (needsReroute(prevVoice, nextVoice)) {
    const routed = await applyScheduleRouting(slug, nextVoice, { mode: "closed" }, origin);
    if (!routed.ok) console.error(`setup: schedule re-route failed for ${slug}:`, routed.error);
  }

  // Only move early stages forward, and only if nobody changed the stage meanwhile.
  const prevStage = isStage(freshClient.stage) ? freshClient.stage : "signed_up";
  let stage: string = prevStage;
  const nextStage = stageAfterSetupAll(prevStage);
  if (nextStage !== prevStage) {
    const { data: moved } = await supabase.from("clients").update({ stage: nextStage }).eq("slug", slug).eq("stage", prevStage).select("stage").maybeSingle();
    if (moved) stage = nextStage;
  }
  return { ok: true, stage, results };
}

/** Payment confirmed: build everything once, then tell Vince what's waiting. Never throws. */
export async function autoSetup(slug: string, origin: string): Promise<void> {
  try {
    const { data: c } = await getSupabaseAdmin().from("clients").select("slug, name, services, stage").eq("slug", slug).maybeSingle();
    if (!c || !shouldAutoStart(c.services || {}, c.stage)) return;
    const r = await runClientSetup(slug, origin);
    if (!r.ok) {
      console.error(`autoSetup ${slug}:`, r.error);
      return;
    }
    const { data: built } = await getSupabaseAdmin().from("clients").select("slug, name, services").eq("slug", slug).maybeSingle();
    const cards = draftCards(built ? [built as { slug: string; name: string; services: Record<string, Svc> }] : []);
    const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
    if (owner && cards.length) {
      await sendMail({
        to: owner,
        ...ownerDraftsReadyEmail({
          business: c.name,
          drafts: cards.filter((x) => x.kind === "review").length,
          waiting: cards.filter((x) => x.kind === "waiting").length,
          failed: cards.filter((x) => x.kind === "failed").length,
          reviewUrl: `${origin}/dashboard?view=review`,
        }),
      });
    }
  } catch (e) {
    console.error(`autoSetup ${slug} crashed:`, e instanceof Error ? e.message : e);
  }
}

/** Daily safety net: paid clients whose automatic setup never ran (function killed, deploy mid-run). */
export async function resumeStuckSetups(origin: string): Promise<number> {
  const { data, error } = await getSupabaseAdmin().from("clients").select("slug, stage, billing_status, paid_at, services").eq("billing_status", "paid").limit(200);
  if (error) {
    console.error("resumeStuckSetups:", error.message);
    return 0;
  }
  const slugs = stuckAutoStarts((data || []) as Parameters<typeof stuckAutoStarts>[0], Date.now());
  for (const s of slugs) await autoSetup(s, origin);
  return slugs.length;
}
