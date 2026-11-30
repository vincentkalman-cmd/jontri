import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { getSupabaseAdmin } from "@/lib/supabase";
import { safeFetchPage, normalizeUserUrl } from "@/lib/safe-fetch";
import { pageText } from "@/lib/page-text";
import { extractFacts, newMockupId } from "@/lib/mockup-prompt";
import { NO_THINKING_SONNET, textOf } from "@/lib/claude";
import { buildPlanPrompt, parsePlan, buildLayoutPrompt, parseLayout, buildPagePrompt, parsePageBody, servicePages, type SiteFacts, type SitePlan, type SitePage } from "@/lib/site-plan";
import { assemblePage } from "@/lib/site-html";

const MODEL = "claude-sonnet-5-5";
const BUDGET_MS = 270_000;
type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function ensureSite(slug: string): Promise<{ preview_token: string }> {
  const sb = getSupabaseAdmin();
  const { data } = await sb.from("sites").select("preview_token").eq("slug", slug).maybeSingle();
  if (data) return data as { preview_token: string };
  const token = newMockupId(randomBytes);
  const { error } = await sb.from("sites").insert({ slug, preview_token: token, owner_token: newMockupId(randomBytes), status: "building" });
  if (error) throw new Error(error.message);
  return { preview_token: token };
}

/**
 * Claim the site for a build and start it in its own function (own 300s budget).
 * "busy": a build is already running (started under 10 minutes ago). "approved": the client approved it; never rebuild over that.
 */
export async function startSiteBuild(slug: string, origin: string): Promise<"started" | "busy" | "approved"> {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET isn't set, so the website build can't start.");
  await ensureSite(slug);
  const sb = getSupabaseAdmin();
  const { data: cur } = await sb.from("sites").select("status, build_started_at").eq("slug", slug).maybeSingle();
  if (cur?.status === "client_approved") return "approved";
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
  // Conditional claim: only one build at a time (a stuck one can be taken over after 10 minutes).
  const { data: claimed } = await sb
    .from("sites")
    .update({ status: "building", error: null, build_started_at: now, updated_at: now })
    .eq("slug", slug)
    .or(`status.neq.building,build_started_at.is.null,build_started_at.lt.${staleBefore}`)
    .select("slug")
    .maybeSingle();
  if (!claimed) return "busy";
  // Don't wait for the build itself; just make sure the request went out.
  void fetch(`${origin}/api/sites/build/${encodeURIComponent(slug)}`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(280_000) }).catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));
  return "started";
}

const LINK_WORDS = /service|about|contact|repair|install|team|area|what-we-do|our-work/i;

async function gatherSiteFacts(slug: string): Promise<{ facts: SiteFacts; instructions: string }> {
  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("name, industry, description").eq("slug", slug).maybeSingle();
  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const { data: site } = await sb.from("sites").select("instructions").eq("slug", slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Obj>;
  const ob = (config.onboarding || {}) as Obj;
  const details = (ob.details || {}) as Obj;
  const voice = (config["voice-agent"] || {}) as Obj;
  const siteUrl = normalizeUserUrl(str(ob.website) || str((config.client || {}).website));
  const pagesText: { url: string; text: string }[] = [];
  let base = { phone: "", address: "", images: [] as string[], name: "" };
  const foundTitles: string[] = [];
  if (siteUrl) {
    const home = await safeFetchPage(siteUrl, { timeoutMs: 10_000 }).catch(() => null);
    if (home) {
      const text = pageText(home.html).slice(0, 6000);
      const f = extractFacts(home.html, text, home.finalUrl);
      base = { phone: f.phone, address: f.address, images: f.images, name: f.name };
      pagesText.push({ url: home.finalUrl, text });
      const host = new URL(home.finalUrl).host;
      const links = [...home.html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
        .map((m) => ({ href: m[1], label: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }))
        .map((l) => { try { return { url: new URL(l.href.replace(/&amp;/g, "&"), home.finalUrl), label: l.label }; } catch { return null; } })
        .filter((l): l is { url: URL; label: string } => Boolean(l && l.url.host === host && l.url.protocol === "https:" && (LINK_WORDS.test(l.url.pathname) || LINK_WORDS.test(l.label))));
      const unique = [...new Map(links.map((l) => [l.url.pathname, l])).values()].filter((l) => l.url.pathname !== new URL(home.finalUrl).pathname).slice(0, 5);
      for (const l of unique) if (/service|repair|install/i.test(l.url.pathname) && l.label.length <= 60) foundTitles.push(l.label);
      const extra = await Promise.all(unique.map((l) => safeFetchPage(l.url, { timeoutMs: 10_000 }).catch(() => null)));
      let total = text.length;
      for (const p of extra) {
        if (!p || total > 20_000) continue;
        const t = pageText(p.html).slice(0, Math.min(6000, 20_000 - total));
        total += t.length;
        pagesText.push({ url: p.finalUrl, text: t });
      }
    }
  }
  const servicesOffered = [str(details.servicesOffered) || str(client?.description), ...servicePages("", foundTitles).map((s) => s.name)].filter(Boolean).join(", ");
  return {
    facts: {
      slug,
      name: str(client?.name) || base.name || slug,
      industry: str(client?.industry),
      site: siteUrl ? siteUrl.host.replace(/^www\./, "") : "",
      phone: str(voice.businessPhone) || base.phone,
      address: base.address,
      hours: str(details.businessHours),
      area: str(details.targetArea),
      bookingUrl: str(details.bookingUrl),
      servicesOffered,
      images: base.images,
      pagesText,
    },
    instructions: str(site?.instructions),
  };
}

async function ask(anthropic: Anthropic, p: { system: string; user: string }, deadline: number, maxTokens: number): Promise<string> {
  const timeout = Math.min(120_000, deadline - Date.now());
  if (timeout < 15_000) throw new Error("ran out of time");
  const resp = await anthropic.messages.create({ model: MODEL, thinking: NO_THINKING_SONNET, max_tokens: maxTokens, system: p.system, messages: [{ role: "user", content: p.user }] }, { timeout });
  return textOf(resp);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }));
  return out;
}

async function finish(slug: string, ok: boolean, detail: string, version?: number): Promise<void> {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  await sb.from("sites").update({ status: ok ? "owner_review" : "failed", error: ok ? null : detail.slice(0, 500), ...(version ? { draft_version: version } : {}), updated_at: now }).eq("slug", slug);
  const { data: c } = await sb.from("clients").select("services").eq("slug", slug).maybeSingle();
  if (!c) return;
  const services = (c.services || {}) as Record<string, Obj>;
  if (!services.website) return;
  services.website = { ...services.website, status: ok ? "active" : "error", review: "draft", built_at: now, updated_at: now, detail };
  await sb.from("clients").update({ services }).eq("slug", slug);
}

/** Plan → layout → pages (3 at a time, one retry each) → save a new version. Never throws. */
export async function buildSite(slug: string, origin: string): Promise<void> {
  const deadline = Date.now() + BUDGET_MS;
  try {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("ANTHROPIC_API_KEY isn't set");
    const anthropic = new Anthropic({ apiKey: key, maxRetries: 0 });
    const { facts, instructions } = await gatherSiteFacts(slug);
    const plan: SitePlan | null = parsePlan(await ask(anthropic, buildPlanPrompt(facts, instructions), deadline, 3000));
    if (!plan) throw new Error("The AI's site plan wasn't usable");
    const layout = parseLayout(await ask(anthropic, buildLayoutPrompt(plan, facts, instructions), deadline, 8000));
    if (!layout) throw new Error("The AI's layout wasn't usable");
    const pages = await mapLimit(plan.pages, 3, async (page: SitePage) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const body = parsePageBody(await ask(anthropic, buildPagePrompt(plan, page, facts, instructions), deadline, 12_000).catch(() => ""));
        if (body) return { path: page.path, title: page.title, description: page.description, html: assemblePage({ plan, layout, page, body, facts, origin }) };
      }
      throw new Error(`The ${page.name} page failed to build`);
    });
    const sb = getSupabaseAdmin();
    const { data: last } = await sb.from("site_versions").select("version").eq("slug", slug).order("version", { ascending: false }).limit(1).maybeSingle();
    const version = ((last?.version as number) || 0) + 1;
    const { error } = await sb.from("site_versions").insert({ slug, version, plan, layout, pages });
    if (error) throw new Error(`Couldn't save the site: ${error.message}`);
    await finish(slug, true, `Website built: ${pages.length} pages. Open the preview to review.`, version);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    console.error(`site build ${slug}:`, msg);
    await finish(slug, false, `Website build failed: ${msg}`).catch(() => {});
  }
}
