// src/lib/weekly-audit.ts
/** Weekly service audit rules. Pure — no imports. */

export type Check = { service: string; name: string; ok: boolean | null; detail: string };
export type VapiCall = { startedAt?: string; endedAt?: string; endedReason?: string };

export function weekStart(nowMs: number): string {
  const d = new Date(nowMs);
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back));
  return monday.toISOString().slice(0, 10);
}

const isErrored = (r = "") => r.includes("error") || r.startsWith("pipeline-");
const isHandedOff = (r = "") => r.includes("forward") || r.includes("transfer");

export function voiceCallStats(calls: VapiCall[], isAfterHours?: (ms: number) => boolean) {
  const total = calls.length;
  const errored = calls.filter((c) => isErrored(c.endedReason)).length;
  const ok = calls.filter((c) => !isErrored(c.endedReason));
  const mins = ok
    .map((c) => (c.startedAt && c.endedAt ? (Date.parse(c.endedAt) - Date.parse(c.startedAt)) / 60_000 : NaN))
    .filter((m) => Number.isFinite(m) && m >= 0);
  const stats: { total: number; answered: number; handedOff: number; avgMinutes: number; afterHours?: number; errored: number } = {
    total,
    answered: ok.length,
    handedOff: ok.filter((c) => isHandedOff(c.endedReason)).length,
    avgMinutes: mins.length ? Math.round((mins.reduce((a, b) => a + b, 0) / mins.length) * 10) / 10 : 0,
    errored,
  };
  if (isAfterHours) stats.afterHours = ok.filter((c) => c.startedAt && isAfterHours(Date.parse(c.startedAt))).length;
  return stats;
}

export function voiceCallsHealthy(s: { total: number; errored: number }): boolean {
  return !(s.errored >= 3 && s.total > 0 && s.errored / s.total >= 0.3);
}

export function scoreDrops(prev: Record<string, number> | undefined, next: Record<string, number>): string[] {
  if (!prev) return [];
  // Speed is a single fetch's response time: one slow moment would hold a client's summary.
  return Object.keys(next).filter((k) => k !== "speed" && typeof prev[k] === "number" && prev[k] - next[k] >= 15);
}

/** The chat widget puts the visitor's message in history before sending, so "new" means no assistant reply yet. */
export function isNewConversation(history: unknown): boolean {
  return !Array.isArray(history) || !history.some((m) => m && typeof m === "object" && (m as { role?: unknown }).role === "assistant");
}

export function callsCheck(ok: boolean, status: number, stats: { total: number; errored: number; answered: number } | null): Check {
  const name = "Calls completing";
  if (!ok || !stats) return { service: "voice-agent", name, ok: false, detail: `Couldn't read this week's calls from Vapi (${status})` };
  const healthy = voiceCallsHealthy(stats);
  return { service: "voice-agent", name, ok: healthy, detail: healthy ? `${stats.answered} calls this week` : `${stats.errored} of ${stats.total} calls ended in errors` };
}

export function siteCheck(host: string, status: number, drops: string[]): Check {
  if (status >= 400) return { service: "seo-audit", name: "Website reachable", ok: false, detail: `${host} returned an error page (${status})` };
  return { service: "seo-audit", name: "Website scores", ok: drops.length === 0, detail: drops.length ? `Dropped 15+ points: ${drops.join(", ")}` : "No big drops" };
}

export function embedPresent(html: string, slug: string): boolean {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`/api/chatbot\\?(?:[^"'\\s>]*&(?:amp;)?)?client=${esc}(?=["'&\\s>]|$)`).test(html);
}

export function numberLinked(phone: { assistantId?: string | null; server?: { url?: string } | null }, assistantId: string): boolean {
  if (!assistantId) return false;
  return phone.assistantId === assistantId || Boolean(phone.server?.url && phone.server.url.includes(assistantId));
}

export function auditStatus(checks: Check[]): "healthy" | "attention" {
  return checks.some((c) => c.ok === false) ? "attention" : "healthy";
}

export function shouldSendSummary(row: { status: string; sent_at: string | null } | null): boolean {
  return Boolean(row && row.status === "healthy" && !row.sent_at);
}

export type AlertCard = { slug: string; business: string; weekStart: string; problems: string[] };

export function alertCards(
  rows: { slug: string; week_start: string; status: string; resolved_at: string | null; checks: Check[] }[],
  names: Record<string, string>,
): AlertCard[] {
  // Only each client's newest audited week counts: a newer week supersedes an older unresolved alert.
  const newest = new Map<string, string>();
  for (const r of rows) if (!newest.has(r.slug) || r.week_start > (newest.get(r.slug) as string)) newest.set(r.slug, r.week_start);
  return rows
    .filter((r) => r.week_start === newest.get(r.slug) && r.status === "attention" && !r.resolved_at)
    .map((r) => ({
      slug: r.slug,
      business: names[r.slug] || r.slug,
      weekStart: r.week_start,
      problems: (r.checks || []).filter((c) => c.ok === false).map((c) => `${c.name}: ${c.detail}`),
    }));
}

export function liveSiteCheck(host: string, slug: string, r: { ok: boolean; status: number; siteHeader: string | null; https: boolean }): Check {
  const name = "Website loads";
  if (!r.ok) return { service: "website", name, ok: false, detail: `Couldn't load ${host}` };
  if (r.status >= 400) return { service: "website", name, ok: false, detail: `${host} returned an error page (${r.status})` };
  if (!r.https) return { service: "website", name, ok: false, detail: `${host} isn't loading over HTTPS` };
  if (r.siteHeader !== slug) return { service: "website", name, ok: false, detail: `${host} isn't showing your Jontri website (it may point somewhere else now)` };
  return { service: "website", name, ok: true, detail: `${host} is up` };
}

export function domainPointsCheck(domain: string, state: { status: string; reason: string } | null): Check {
  const name = "Domain points to us";
  if (!state) return { service: "website", name, ok: null, detail: "Couldn't check the domain this week" };
  if (state.status === "verified") return { service: "website", name, ok: true, detail: `${domain} points to Jontri` };
  return { service: "website", name, ok: false, detail: `${domain}: ${state.reason || "DNS changed."} Records: A @ → 76.76.21.21, CNAME www → cname.vercel-dns.com` };
}

export function formPresent(html: string): boolean {
  return /<form\b[^>]*action="\/_jontri\/contact"/i.test(html);
}

export function formCheck(slug: string, hasForm: boolean, endpoint: { status: number; siteHeader: string | null } | null): Check {
  const name = "Contact form works";
  if (!hasForm) return { service: "website", name, ok: false, detail: "No working contact form on the home or contact page" };
  if (!endpoint || endpoint.siteHeader !== slug || endpoint.status !== 405) return { service: "website", name, ok: false, detail: "The form's handler didn't answer" };
  return { service: "website", name, ok: true, detail: "Form posts to Jontri" };
}
