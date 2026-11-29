/** Website mockups: daily cap, rows in Supabase, and the background build. Server only. */
import Anthropic from "@anthropic-ai/sdk";
import { getSupabaseAdmin } from "@/lib/supabase";
import { safeFetchPage } from "@/lib/safe-fetch";
import { pageText } from "@/lib/page-text";
import { NO_THINKING_SONNET, textOf } from "@/lib/claude";
import { extractFacts, buildMockupPrompt, sanitizeMockupHtml, mockupState } from "@/lib/mockup-prompt";
import { mockupReadyEmail, mockupFailedEmail, ownerMockupLeadEmail } from "@/lib/lifecycle-emails";
import { sendMail } from "@/lib/mailer";
import { BOOKING_URL } from "@/lib/constants";

export const MOCKUP_DAILY_LIMIT = Number(process.env.MOCKUP_DAILY_LIMIT || 25);
const MODEL = "claude-sonnet-5-5";

export interface MockupRow { id: string; site: string; business_name: string | null; status: "building" | "ready" | "failed"; html: string | null; created_at: string; expires_at: string }

export async function claimMockupRun(): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("claim_mockup_run", { p_limit: MOCKUP_DAILY_LIMIT });
    if (error) {
      console.error("claim_mockup_run failed (failing open):", error.message);
      return true;
    }
    return data === true;
  } catch (e) {
    console.error("claim_mockup_run unavailable (failing open):", e instanceof Error ? e.message : e);
    return true;
  }
}

export async function createMockup(id: string, email: string, site: string): Promise<boolean> {
  const { error } = await getSupabaseAdmin().from("mockups").insert({ id, email, site, status: "building" });
  if (error) console.error("createMockup failed:", error.message);
  return !error;
}

export async function getMockup(id: string): Promise<MockupRow | null> {
  const { data, error } = await getSupabaseAdmin().from("mockups").select("id,site,business_name,status,html,created_at,expires_at").eq("id", id).maybeSingle();
  if (error) {
    console.error("getMockup failed:", error.message);
    return null;
  }
  return (data as MockupRow | null) || null;
}

// Vercel stops the function at 300s (route maxDuration). Finish before that so the failure path still runs.
const JOB_BUDGET_MS = 270_000;

async function generate(url: URL, deadline: number): Promise<{ html: string; name: string }> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY isn't set");
  const page = await safeFetchPage(url);
  if (page.status >= 400) throw new Error(`site returned ${page.status}`);
  const facts = extractFacts(page.html, pageText(page.html), page.finalUrl);
  const { system, user } = buildMockupPrompt(facts);
  const timeout = deadline - Date.now();
  if (timeout < 30_000) throw new Error("ran out of time before generating");
  // No retries: a retry after a slow attempt would outlive the function and skip the failure emails.
  const anthropic = new Anthropic({ apiKey: key, timeout, maxRetries: 0 });
  const resp = await anthropic.messages.create({ model: MODEL, thinking: NO_THINKING_SONNET, max_tokens: 16_000, system, messages: [{ role: "user", content: user }] });
  const html = sanitizeMockupHtml(textOf(resp));
  if (!html) throw new Error(`model returned no usable HTML (stop: ${resp.stop_reason})`);
  return { html, name: facts.name };
}

export async function runMockupJob(p: { id: string; email: string; url: URL; origin: string }): Promise<void> {
  const deadline = Date.now() + JOB_BUDGET_MS;
  const site = p.url.hostname.replace(/^www\./, "");
  try {
    const { html, name } = await generate(p.url, deadline);
    const sb = getSupabaseAdmin();
    const { error } = await sb.from("mockups").update({ status: "ready", html, business_name: name }).eq("id", p.id);
    if (error) throw new Error(`save failed: ${error.message}`);
    const link = `${p.origin}/mockup/${p.id}`;
    const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
    const dashboardUrl = `${p.origin}/dashboard`;
    await Promise.allSettled([
      sendMail({ to: p.email, ...mockupReadyEmail({ site, url: link, bookingUrl: BOOKING_URL, signupUrl: `${p.origin}/onboarding` }) }),
      owner ? sendMail({ to: owner, replyTo: p.email, ...ownerMockupLeadEmail({ email: p.email, site, outcome: "ready", url: link, dashboardUrl }) }) : Promise.resolve(false),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`mockup ${p.id} failed:`, msg);
    await failMockup({ id: p.id, email: p.email, site }, msg, p.origin);
  }
}

/** Mark a build failed and tell both sides. Never throws. */
async function failMockup(m: { id: string; email: string; site: string }, reason: string, origin: string): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin().from("mockups").update({ status: "failed", error: reason.slice(0, 500) }).eq("id", m.id);
    if (error) console.error(`mockup ${m.id}: couldn't save failure:`, error.message);
  } catch (e) {
    console.error(`mockup ${m.id}: couldn't save failure:`, e instanceof Error ? e.message : e);
  }
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  await Promise.allSettled([
    sendMail({ to: m.email, ...mockupFailedEmail({ site: m.site, bookingUrl: BOOKING_URL }) }),
    owner ? sendMail({ to: owner, replyTo: m.email, ...ownerMockupLeadEmail({ email: m.email, site: m.site, outcome: "failed", dashboardUrl: `${origin}/dashboard` }) }) : Promise.resolve(false),
  ]);
}

/** Builds whose server function was killed stay "building"; the daily cron fails them and sends the emails. */
export async function failStaleMockups(origin: string): Promise<number> {
  const cutoff = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data, error } = await getSupabaseAdmin().from("mockups").select("id,email,site").eq("status", "building").lt("created_at", cutoff).limit(50);
  if (error) {
    console.error("failStaleMockups:", error.message);
    return 0;
  }
  for (const m of data || []) await failMockup(m as { id: string; email: string; site: string }, "build timed out", origin);
  return data?.length || 0;
}

/** What a mockup link should show right now (expired, failed and stuck builds are "gone"). */
export function mockupStateNow(m: MockupRow): "ready" | "building" | "gone" {
  return mockupState(m, Date.now());
}
