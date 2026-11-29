/** Website mockups: daily cap, rows in Supabase, and the background build. Server only. */
import Anthropic from "@anthropic-ai/sdk";
import { getSupabaseAdmin } from "@/lib/supabase";
import { safeFetchPage } from "@/lib/safe-fetch";
import { pageText } from "@/lib/page-text";
import { NO_THINKING_SONNET, textOf } from "@/lib/claude";
import { extractFacts, buildMockupPrompt, sanitizeMockupHtml } from "@/lib/mockup-prompt";
import { mockupReadyEmail, mockupFailedEmail, ownerMockupLeadEmail } from "@/lib/lifecycle-emails";
import { sendMail } from "@/lib/mailer";
import { BOOKING_URL } from "@/lib/constants";

export const MOCKUP_DAILY_LIMIT = Number(process.env.MOCKUP_DAILY_LIMIT || 25);
const MODEL = "claude-sonnet-5-5";

export interface MockupRow { id: string; site: string; business_name: string | null; status: "building" | "ready" | "failed"; html: string | null; expires_at: string }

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
  const { data, error } = await getSupabaseAdmin().from("mockups").select("id,site,business_name,status,html,expires_at").eq("id", id).maybeSingle();
  if (error) {
    console.error("getMockup failed:", error.message);
    return null;
  }
  return (data as MockupRow | null) || null;
}

async function generate(url: URL): Promise<{ html: string; name: string }> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY isn't set");
  const page = await safeFetchPage(url);
  if (page.status >= 400) throw new Error(`site returned ${page.status}`);
  const facts = extractFacts(page.html, pageText(page.html), page.finalUrl);
  const { system, user } = buildMockupPrompt(facts);
  const anthropic = new Anthropic({ apiKey: key, timeout: 240_000 });
  const resp = await anthropic.messages.create({ model: MODEL, thinking: NO_THINKING_SONNET, max_tokens: 16_000, system, messages: [{ role: "user", content: user }] });
  const html = sanitizeMockupHtml(textOf(resp));
  if (!html) throw new Error(`model returned no usable HTML (stop: ${resp.stop_reason})`);
  return { html, name: facts.name };
}

export async function runMockupJob(p: { id: string; email: string; url: URL; origin: string }): Promise<void> {
  const sb = getSupabaseAdmin();
  const site = p.url.hostname.replace(/^www\./, "");
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const dashboardUrl = `${p.origin}/dashboard`;
  try {
    const { html, name } = await generate(p.url);
    const { error } = await sb.from("mockups").update({ status: "ready", html, business_name: name }).eq("id", p.id);
    if (error) throw new Error(`save failed: ${error.message}`);
    const link = `${p.origin}/mockup/${p.id}`;
    await Promise.allSettled([
      sendMail({ to: p.email, ...mockupReadyEmail({ site, url: link, bookingUrl: BOOKING_URL, signupUrl: `${p.origin}/onboarding` }) }),
      owner ? sendMail({ to: owner, replyTo: p.email, ...ownerMockupLeadEmail({ email: p.email, site, outcome: "ready", url: link, dashboardUrl }) }) : Promise.resolve(false),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`mockup ${p.id} failed:`, msg);
    await sb.from("mockups").update({ status: "failed", error: msg.slice(0, 500) }).eq("id", p.id);
    await Promise.allSettled([
      sendMail({ to: p.email, ...mockupFailedEmail({ site, bookingUrl: BOOKING_URL }) }),
      owner ? sendMail({ to: owner, replyTo: p.email, ...ownerMockupLeadEmail({ email: p.email, site, outcome: "failed", dashboardUrl }) }) : Promise.resolve(false),
    ]);
  }
}

export function isExpired(m: Pick<MockupRow, "expires_at">): boolean {
  return Date.parse(m.expires_at) < Date.now();
}
