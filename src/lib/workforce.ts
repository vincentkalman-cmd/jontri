/** Every AI worker across clients and its health. Pure — type imports only. */
import type { HomeClient, AuditRow } from "./dashboard-home";

export const WORKER_KINDS = [
  { key: "chatbot", label: "Chatbots" },
  { key: "voice-agent", label: "AI receptionists" },
  { key: "website", label: "Websites" },
  { key: "seo-audit", label: "SEO audits" },
  { key: "ai-seo", label: "AI search reports" },
];
export type WorkerStatus = "healthy" | "needs_setup" | "flagged" | "building" | "paused";
export type WorkerRow = { slug: string; business: string; service: string; status: WorkerStatus; lastCheck: { ok: boolean | null; detail: string; weekStart: string } | null };
export type WorkerNode = { key: string; label: string; running: number; healthy: number; waiting: number; flagged: number; tone: "ok" | "waiting" | "flagged" | "idle" };

const KIND_KEYS = WORKER_KINDS.map((k) => k.key);
const approved = (review: string | undefined) => review === undefined || review === "approved";

export function workerRows(clients: HomeClient[], audits: AuditRow[]): WorkerRow[] {
  const newest = new Map<string, AuditRow>();
  for (const r of audits) {
    const cur = newest.get(r.slug);
    if (!cur || r.week_start > cur.week_start) newest.set(r.slug, r);
  }
  const rows: WorkerRow[] = [];
  for (const c of clients) {
    const audit = newest.get(c.slug);
    for (const key of KIND_KEYS) {
      const svc = c.services?.[key];
      if (!svc) continue;
      const checks = (audit?.checks || []).filter((x) => x.service === key);
      const pick = checks.find((x) => x.ok === false) || checks[0];
      const lastCheck = pick && audit ? { ok: pick.ok, detail: pick.detail, weekStart: audit.week_start } : null;
      let status: WorkerStatus;
      if (c.stage === "paused") status = "paused";
      else if (svc.status === "error") status = "flagged";
      else if (svc.status === "needs_setup") status = "needs_setup";
      else if (svc.status === "active" && approved(svc.review)) status = lastCheck?.ok === false ? "flagged" : "healthy";
      else status = "building";
      rows.push({ slug: c.slug, business: c.name, service: key, status, lastCheck });
    }
  }
  return rows;
}

export function workforceSummary(rows: WorkerRow[]): { running: number; healthy: number; health: number | null; nodes: WorkerNode[] } {
  const isRunning = (r: WorkerRow) => r.status === "healthy" || r.status === "flagged";
  const running = rows.filter(isRunning);
  const healthy = running.filter((r) => r.status === "healthy").length;
  const nodes = WORKER_KINDS.map((k) => {
    const mine = rows.filter((r) => r.service === k.key);
    const n = {
      key: k.key,
      label: k.label,
      running: mine.filter(isRunning).length,
      healthy: mine.filter((r) => r.status === "healthy").length,
      waiting: mine.filter((r) => r.status === "needs_setup").length,
      flagged: mine.filter((r) => r.status === "flagged").length,
    };
    const tone: WorkerNode["tone"] = n.flagged ? "flagged" : n.waiting ? "waiting" : n.running ? "ok" : "idle";
    return { ...n, tone };
  });
  return { running: running.length, healthy, health: running.length ? Math.round((healthy / running.length) * 100) : null, nodes };
}

/** The weekly audit cron runs Mondays at 14:00 UTC. */
export function nextAuditAt(nowMs: number): number {
  const d = new Date(nowMs);
  const daysToMon = (8 - d.getUTCDay()) % 7; // 0 when today is Monday
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysToMon, 14, 0, 0);
  if (t <= nowMs) t += 7 * 86_400_000;
  return t;
}
