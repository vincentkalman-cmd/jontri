/** Owner Home numbers from stored rows. Pure — no imports. */

export type HomeClient = {
  slug: string;
  name: string;
  stage: string;
  billing_status: string | null;
  created_at: string;
  services: Record<string, { status?: string; review?: string; built_at?: string; reviewed_at?: string; detail?: string }>;
};
export type AuditRow = { slug: string; week_start: string; checks: { service: string; name: string; ok: boolean | null; detail: string }[] };
export type AttentionItem = { kind: "failed" | "alert" | "past_due" | "needs_setup" | "dns"; slug: string; business: string; text: string; href: string };
export type Activity = { at: string; slug: string; business: string; text: string };

const LABELS: Record<string, string> = { chatbot: "AI Chatbot", "voice-agent": "AI receptionist", "seo-audit": "SEO audit", "ai-seo": "AI search report", website: "Website" };
const label = (k: string) => LABELS[k] || k.replace(/-/g, " ");
const clientHref = (slug: string) => `/dashboard/clients?client=${encodeURIComponent(slug)}`;

export function activeClients(clients: HomeClient[]): { active: number; total: number } {
  return { active: clients.filter((c) => ["building", "review", "live"].includes(c.stage)).length, total: clients.length };
}

export function needsAttention(
  clients: HomeClient[],
  alerts: { slug: string; business: string; problems: string[] }[],
  dnsWaiting: { slug: string; business: string; domain: string }[] = [],
): AttentionItem[] {
  const failed: AttentionItem[] = [];
  const pastDue: AttentionItem[] = [];
  const setup: AttentionItem[] = [];
  for (const c of clients) {
    if (c.stage === "paused") continue;
    for (const [k, s] of Object.entries(c.services || {})) {
      if (s?.status === "error") failed.push({ kind: "failed", slug: c.slug, business: c.name, text: `${label(k)}: ${s.detail || "build failed"}`, href: "/dashboard/review" });
      else if (s?.status === "needs_setup")
        setup.push({ kind: "needs_setup", slug: c.slug, business: c.name, text: `${label(k)} needs setup${s.detail ? `: ${s.detail}` : ""}`, href: clientHref(c.slug) });
    }
    if (c.billing_status === "past_due") pastDue.push({ kind: "past_due", slug: c.slug, business: c.name, text: "Payment past due", href: clientHref(c.slug) });
  }
  const alertItems: AttentionItem[] = alerts.map((a) => ({ kind: "alert", slug: a.slug, business: a.business, text: a.problems[0] || "Weekly audit found a problem", href: "/dashboard/review" }));
  const dns: AttentionItem[] = dnsWaiting.map((d) => ({ kind: "dns", slug: d.slug, business: d.business, text: `${d.domain} is waiting for DNS`, href: clientHref(d.slug) }));
  return [...failed, ...alertItems, ...pastDue, ...setup, ...dns].slice(0, 8);
}

export function recentActivity(clients: HomeClient[], siteApprovals: { slug: string; at: string }[]): Activity[] {
  const names = new Map(clients.map((c) => [c.slug, c.name]));
  const out: Activity[] = [];
  for (const c of clients) {
    if (c.created_at) out.push({ at: c.created_at, slug: c.slug, business: c.name, text: "Signed up" });
    for (const [k, s] of Object.entries(c.services || {})) {
      if (s?.built_at) out.push({ at: s.built_at, slug: c.slug, business: c.name, text: `${label(k)} built` });
      if (s?.reviewed_at) out.push({ at: s.reviewed_at, slug: c.slug, business: c.name, text: `You approved ${label(k)}` });
    }
  }
  for (const a of siteApprovals) out.push({ at: a.at, slug: a.slug, business: names.get(a.slug) || a.slug, text: "Approved their website" });
  return out
    .filter((a) => !Number.isNaN(Date.parse(a.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10);
}

/** Receptionist calls per client from each client's newest weekly audit ("7 calls this week" or "2 of 5 calls ended in errors"). */
export function callsFromAudits(audits: AuditRow[]): Record<string, number> {
  const newest = new Map<string, AuditRow>();
  for (const r of audits) {
    const cur = newest.get(r.slug);
    if (!cur || r.week_start > cur.week_start) newest.set(r.slug, r);
  }
  const out: Record<string, number> = {};
  for (const [slug, r] of newest) {
    const check = (r.checks || []).find((c) => c.service === "voice-agent" && /calls/i.test(c.name));
    const detail = check?.detail || "";
    const m = detail.match(/^(\d+) calls this week/) || detail.match(/^\d+ of (\d+) calls/);
    out[slug] = m ? Number(m[1]) : 0;
  }
  return out;
}

export function conversationsThisWeek(chats: number, audits: AuditRow[], forms = 0): { chats: number; calls: number; forms: number } {
  return { chats, calls: Object.values(callsFromAudits(audits)).reduce((n, v) => n + v, 0), forms };
}
