import { getSupabaseAdmin } from "@/lib/supabase";
import { safeFetchPage, normalizeUserUrl, publicFileExists } from "@/lib/safe-fetch";
import { auditHtml } from "@/lib/site-audit";
import { resolveVapiKey } from "@/lib/vapi";
import { readSchedule, aiShouldAnswer } from "@/lib/voice-schedule";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { BOOKING_URL } from "@/lib/constants";
import { isVisibleToClient, type Svc } from "@/lib/review";
import { clientWeeklySummaryEmail, ownerWeeklyDigestEmail } from "@/lib/lifecycle-emails";
import {
  weekStart, voiceCallStats, scoreDrops, embedPresent, numberLinked, auditStatus, shouldSendSummary, alertCards, callsCheck, siteCheck, type Check, type VapiCall,
  liveSiteCheck, domainPointsCheck, formCheck, formPresent,
} from "@/lib/weekly-audit";
import { liveHost } from "@/lib/site-live-rules";
import { checkDomain } from "@/lib/vercel-domains";

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run once, and once more after 30s if it fails: a website down for a minute isn't an alarm. */
async function withRetry<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const first = await fn().catch(() => null as T);
  if (first !== null && ok(first)) return first;
  await wait(30_000);
  return fn();
}

async function vapiGet(key: string, path: string): Promise<{ ok: boolean; status: number; data: unknown }> {
  const res = await fetch(`https://api.vapi.ai${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
}

export async function auditClient(slug: string, origin: string, opts: { send: boolean }): Promise<{ status: "healthy" | "attention"; sent: boolean } | null> {
  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, stage, services, contact_name, contact_email, portal_token").eq("slug", slug).maybeSingle();
  if (!client) return null;
  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Obj>;
  const services = (client.services || {}) as Record<string, Svc>;
  const has = (k: string) => Boolean(services[k]) && isVisibleToClient(services[k]);
  // A Jontri-hosted live website: audit it instead of the client's old site.
  const { data: liveSite } = await sb.from("sites").select("subdomain, domain, domain_status, live_version").eq("slug", slug).maybeSingle();
  const host = liveSite && liveSite.live_version !== null ? liveHost(liveSite, (process.env.SITES_BASE_DOMAIN || "").trim().toLowerCase()) : null;
  const week = weekStart(Date.now());
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: prevRow } = await sb.from("weekly_audits").select("summary").eq("slug", slug).lt("week_start", week).order("week_start", { ascending: false }).limit(1).maybeSingle();
  const prevScores = ((prevRow?.summary || {}) as Obj).scores as Record<string, number> | undefined;

  const checks: Check[] = [];
  const summary: Obj = {};
  try {
    if (has("chatbot")) {
      const reply = await withRetry(
        async () => {
          const r = await fetch(`${origin}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", "x-jontri-test": "1" }, body: JSON.stringify({ slug, message: "What services do you offer?", history: [] }), signal: AbortSignal.timeout(45_000) });
          const d = (await r.json().catch(() => ({}))) as Obj;
          return r.ok && str(d.reply) ? str(d.reply) : "";
        },
        (v) => Boolean(v),
      ).catch(() => "");
      checks.push({ service: "chatbot", name: "Chatbot answers questions", ok: Boolean(reply), detail: reply ? "Answered a test question" : "No reply to a test question" });

      const site = host ? null : normalizeUserUrl(str(config.chatbot?.websiteUrl));
      if (host) checks.push({ service: "chatbot", name: "Chatbot code on website", ok: true, detail: "Built into your Jontri website" });
      else if (!site) checks.push({ service: "chatbot", name: "Chatbot code on website", ok: null, detail: "No website on file" });
      else {
        const found = await withRetry(async () => embedPresent((await safeFetchPage(site)).html, slug), (v) => v).catch(() => false);
        checks.push({ service: "chatbot", name: "Chatbot code on website", ok: found, detail: found ? `Found on ${site.hostname}` : `Not found on ${site.hostname}` });
      }
      const { count: conversations } = await sb.from("chat_events").select("id", { count: "exact", head: true }).eq("slug", slug).eq("kind", "conversation").gte("created_at", since);
      const { count: leads } = await sb.from("chat_events").select("id", { count: "exact", head: true }).eq("slug", slug).eq("kind", "lead").gte("created_at", since);
      summary.chat = { conversations: conversations || 0, leads: leads || 0 };
    }

    if (has("voice-agent")) {
      const voice = config["voice-agent"] || {};
      const key = resolveVapiKey(voice);
      const assistantId = str(voice.assistantId);
      if (!key || !assistantId) checks.push({ service: "voice-agent", name: "AI receptionist online", ok: null, detail: "Not set up yet" });
      else {
        const a = await vapiGet(key, `/assistant/${encodeURIComponent(assistantId)}`);
        checks.push({ service: "voice-agent", name: "AI receptionist online", ok: a.ok, detail: a.ok ? "Assistant found in Vapi" : `Vapi returned ${a.status} for the assistant` });
        const phoneId = str(voice.phoneNumberId);
        if (phoneId) {
          const ph = await vapiGet(key, `/phone-number/${encodeURIComponent(phoneId)}`);
          const linked = ph.ok && numberLinked((ph.data || {}) as { assistantId?: string; server?: { url?: string } }, assistantId);
          checks.push({ service: "voice-agent", name: "Phone number connected", ok: linked, detail: linked ? "Number routes to the AI" : ph.ok ? "Number isn't linked to this assistant" : `Vapi returned ${ph.status} for the number` });
        }
        const c = await vapiGet(key, `/call?assistantId=${encodeURIComponent(assistantId)}&createdAtGt=${encodeURIComponent(since)}&limit=100`);
        const calls = Array.isArray(c.data) ? (c.data as VapiCall[]) : [];
        const sched = readSchedule(voice.schedule);
        const stats = voiceCallStats(calls, sched ? (ms) => aiShouldAnswer({ ...sched, mode: "closed" }, ms) : undefined);
        // A failed listing is a failed check, never a "quiet week".
        checks.push(callsCheck(c.ok, c.status, c.ok ? stats : null));
        if (c.ok) summary.calls = stats;
      }
    }

    if (has("seo-audit")) {
      const site = host ? new URL(`https://${host}/`) : normalizeUserUrl(str(config["seo-audit"]?.websiteUrl));
      if (!site) checks.push({ service: "seo-audit", name: "Website scores", ok: null, detail: "No website on file" });
      else {
        const page = await withRetry(() => safeFetchPage(site), (p) => p.status < 400).catch(() => null);
        if (!page) checks.push({ service: "seo-audit", name: "Website reachable", ok: false, detail: `Couldn't load ${site.hostname}` });
        else if (page.status >= 400) checks.push(siteCheck(site.hostname, page.status, []));
        else {
          const final = new URL(page.finalUrl);
          const audit = auditHtml({ html: page.html, finalUrl: page.finalUrl, responseMs: page.responseMs, hasLlmsTxt: await publicFileExists(final, "/llms.txt") });
          const drops = scoreDrops(prevScores, audit.scores);
          checks.push(siteCheck(site.hostname, page.status, drops));
          summary.scores = audit.scores;
          summary.prevScores = prevScores || null;
        }
      }
    }

    if (host && liveSite) {
      const load = async (path: string) => {
        const r = await fetch(`https://${host}${path}`, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
        return { ok: true, status: r.status, siteHeader: r.headers.get("x-jontri-site"), https: r.url.startsWith("https://"), html: await r.text() };
      };
      const home = await withRetry(() => load("/"), (v) => v.status < 400 && v.siteHeader === slug).catch(() => ({ ok: false, status: 0, siteHeader: null, https: true, html: "" }));
      checks.push(liveSiteCheck(host, slug, home));
      if (liveSite.domain && host === liveSite.domain) {
        const d = await checkDomain(liveSite.domain);
        checks.push(domainPointsCheck(liveSite.domain, d.ok ? d.state : null));
      }
      // The AI puts the form on the contact page; accept it there or on the home page.
      const contact = formPresent(home.html) ? null : await load("/contact").catch(() => null);
      const ep = await fetch(`https://${host}/_jontri/contact`, { signal: AbortSignal.timeout(15_000) })
        .then((r) => ({ status: r.status, siteHeader: r.headers.get("x-jontri-site") }))
        .catch(() => null);
      checks.push(formCheck(slug, formPresent(home.html) || formPresent(contact?.html || ""), ep));
    }
  } catch (e) {
    checks.push({ service: "audit", name: "Audit couldn't run", ok: false, detail: e instanceof Error ? e.message.slice(0, 200) : "Unknown error" });
  }

  const status = auditStatus(checks);
  const now = new Date().toISOString();
  const { data: existing } = await sb.from("weekly_audits").select("status, sent_at").eq("slug", slug).eq("week_start", week).maybeSingle();
  const { error } = await sb
    .from("weekly_audits")
    .upsert({ slug, week_start: week, checks, summary, status, updated_at: now, ...(status === "healthy" ? { resolved_at: now } : {}) }, { onConflict: "slug,week_start" });
  if (error) console.error(`weekly audit ${slug}: couldn't save:`, error.message);

  let sent = false;
  if (opts.send && shouldSendSummary({ status, sent_at: existing?.sent_at ?? null })) sent = await sendSummary(slug, week, origin);
  return { status, sent };
}

async function sendSummary(slug: string, week: string, origin: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("name, contact_name, contact_email, portal_token").eq("slug", slug).maybeSingle();
  const { data: row } = await sb.from("weekly_audits").select("checks, summary").eq("slug", slug).eq("week_start", week).maybeSingle();
  if (!client?.contact_email || !row) return false;
  // Claim the send first so two overlapping runs (cron redelivery, Recheck) can't both email the client.
  const claimedAt = new Date().toISOString();
  const { data: claimed } = await sb.from("weekly_audits").update({ sent_at: claimedAt }).eq("slug", slug).eq("week_start", week).is("sent_at", null).select("slug").maybeSingle();
  if (!claimed) return false;
  const s = (row.summary || {}) as Obj;
  const calls = s.calls as { answered: number; handedOff: number; avgMinutes: number; afterHours?: number } | undefined;
  const ok = await sendMail({
    to: client.contact_email,
    ...clientWeeklySummaryEmail({
      contactName: client.contact_name || "",
      business: client.name,
      calls,
      chat: s.chat as { conversations: number; leads: number } | undefined,
      scores: s.scores ? { now: s.scores as Record<string, number>, prev: (s.prevScores || undefined) as Record<string, number> | undefined } : undefined,
      checksPassed: ((row.checks || []) as Check[]).filter((c) => c.ok === true).map((c) => c.name),
      bookingUrl: BOOKING_URL,
      portalUrl: portalUrl(origin, client.portal_token),
    }),
  });
  if (!ok) await sb.from("weekly_audits").update({ sent_at: null }).eq("slug", slug).eq("week_start", week).eq("sent_at", claimedAt);
  return ok;
}

export async function sendHeldSummary(slug: string, week: string, origin: string): Promise<boolean> {
  const ok = await sendSummary(slug, week, origin);
  // Only clear the alert when the client actually got the summary.
  if (ok) await getSupabaseAdmin().from("weekly_audits").update({ resolved_at: new Date().toISOString() }).eq("slug", slug).eq("week_start", week);
  return ok;
}

export async function sendOwnerDigest(week: string, origin: string, slugs: string[]): Promise<void> {
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  if (!owner || !slugs.length) return;
  const sb = getSupabaseAdmin();
  const { data: rows } = await sb.from("weekly_audits").select("slug, week_start, status, resolved_at, checks, sent_at").eq("week_start", week).in("slug", slugs);
  const { data: clients } = await sb.from("clients").select("slug, name").in("slug", slugs);
  const names = Object.fromEntries((clients || []).map((c) => [c.slug, c.name]));
  const done = new Set((rows || []).map((r) => r.slug));
  const attention = alertCards((rows || []) as Parameters<typeof alertCards>[0], names).map((a) => ({ business: a.business, problems: a.problems }));
  await sendMail({
    to: owner,
    ...ownerWeeklyDigestEmail({
      weekStart: week,
      healthy: (rows || []).filter((r) => r.status === "healthy").length,
      attention,
      pending: slugs.filter((s) => !done.has(s)).map((s) => names[s] || s),
      failedSends: (rows || []).filter((r) => r.status === "healthy" && !r.sent_at).map((r) => names[r.slug] || r.slug),
      reviewUrl: `${origin}/dashboard?view=review`,
    }),
  });
}
