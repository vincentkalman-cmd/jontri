/** Owner review gate for auto-built services. Pure — no imports. */

export const REVIEW_SERVICES = ["chatbot", "voice-agent", "seo-audit", "ai-seo", "website"] as const;
export type ReviewState = "draft" | "approved" | "changes";
export type Svc = { status?: string; detail?: string; review?: string; built_at?: string; reviewed_at?: string; updated_at?: string };

const isReviewService = (k: string) => (REVIEW_SERVICES as readonly string[]).includes(k);
const EARLY_STAGES = ["signed_up", "kickoff", "proposal"];
const LABELS: Record<string, string> = { chatbot: "AI Chatbot", "voice-agent": "AI receptionist", "seo-audit": "SEO audit", "ai-seo": "AI search report", website: "Website" };

export function serviceLabel(key: string): string {
  return LABELS[key] || key.replace(/-/g, " ");
}

export function reviewState(svc: Svc | undefined): ReviewState {
  const r = svc?.review;
  if (r === undefined || r === "approved") return "approved";
  return r === "changes" ? "changes" : "draft";
}

export function isVisibleToClient(svc: Svc | undefined): boolean {
  return reviewState(svc) === "approved";
}

export function shouldAutoStart(services: Record<string, Svc>, stage: string): boolean {
  const keys = Object.keys(services || {}).filter(isReviewService);
  return keys.length > 0 && EARLY_STAGES.includes(stage) && keys.every((k) => services[k]?.status === "pending");
}

export function stuckAutoStarts(
  clients: { slug: string; stage: string; billing_status: string | null; paid_at: string | null; services: Record<string, Svc> }[],
  nowMs: number,
): string[] {
  return clients
    .filter((c) => c.billing_status === "paid" && c.paid_at && nowMs - Date.parse(c.paid_at) > 15 * 60_000 && shouldAutoStart(c.services || {}, c.stage))
    .map((c) => c.slug);
}

export type DraftCard = { slug: string; business: string; service: string; label: string; kind: "review" | "waiting" | "failed" | "rebuilding"; builtAt: string; detail: string };

export function draftCards(clients: { slug: string; name: string; services: Record<string, Svc> }[]): DraftCard[] {
  const cards: DraftCard[] = [];
  for (const c of clients) {
    for (const [key, svc] of Object.entries(c.services || {})) {
      if (!isReviewService(key)) continue;
      const state = reviewState(svc);
      if (state === "approved") continue;
      const kind: DraftCard["kind"] = state === "changes" || svc.status === "pending" ? "rebuilding" : svc.status === "needs_setup" ? "waiting" : svc.status === "error" ? "failed" : "review";
      cards.push({ slug: c.slug, business: c.name, service: key, label: serviceLabel(key), kind, builtAt: svc.built_at || svc.updated_at || "", detail: svc.detail || "" });
    }
  }
  return cards.sort((a, b) => a.builtAt.localeCompare(b.builtAt));
}

export function stageAfterApproval(services: Record<string, Svc>, stage: string): string {
  if (stage !== "building") return stage;
  const keys = Object.keys(services || {}).filter(isReviewService);
  return keys.length > 0 && keys.every((k) => reviewState(services[k]) === "approved") ? "review" : stage;
}

const NOTE_MAX = 1000;
const TOTAL_MAX = 4000;

export function appendInstruction(existing: unknown, note: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof note !== "string" || !note.trim()) return { ok: false, error: "Write what you'd like changed." };
  const n = note.trim();
  if (n.length > NOTE_MAX) return { ok: false, error: `Keep the note under ${NOTE_MAX} characters.` };
  const notes = (typeof existing === "string" && existing.trim() ? existing.trim().split(/\n\n+/) : []).concat(n);
  while (notes.length > 1 && notes.join("\n\n").length > TOTAL_MAX) notes.shift();
  return { ok: true, value: notes.join("\n\n").slice(-TOTAL_MAX) };
}

export function missingWebsiteServices(services: Record<string, Svc>): string[] {
  return Object.entries(services || {})
    .filter(([k, s]) => isReviewService(k) && s?.status === "needs_setup" && /website url/i.test(s.detail || ""))
    .map(([k]) => k);
}

const LIVE_STAGES = ["review", "live", "paused"];

/**
 * Mark freshly built review services as drafts. On clients already past review, services the owner had
 * approved stay approved: their changes are live anyway (same assistant, same chat), and hiding them
 * would blank the client's portal and re-send "ready" emails.
 */
export function stampDrafts(services: Record<string, Svc>, built: string[], now: string, stage = ""): Record<string, Svc> {
  const out: Record<string, Svc> = { ...services };
  for (const k of built) {
    if (!isReviewService(k) || !out[k]) continue;
    if (LIVE_STAGES.includes(stage) && reviewState(out[k]) === "approved") continue;
    const rest: Svc = { ...out[k] };
    delete rest.reviewed_at;
    out[k] = { ...rest, review: "draft", built_at: now };
  }
  return out;
}

/** A background rebuild that couldn't finish: show it as a failed draft (with Rebuild) instead of "Rebuilding…" forever. */
export function markRebuildFailed(services: Record<string, Svc>, key: string, error: string, now: string): Record<string, Svc> {
  if (!services[key]) return services;
  return { ...services, [key]: { status: "error", review: "draft", detail: `Rebuild failed: ${error}`.slice(0, 300), built_at: now } };
}

function firstJsonArray(text: string): unknown[] | null {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function parseRevisedFixes(text: string): { label: string; fix: string }[] | null {
  const arr = firstJsonArray(text);
  if (!arr || arr.length === 0) return null;
  const out: { label: string; fix: string }[] = [];
  for (const v of arr.slice(0, 8)) {
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    if (typeof o.label !== "string" || typeof o.fix !== "string" || !o.label.trim() || !o.fix.trim()) return null;
    out.push({ label: o.label.trim().slice(0, 120), fix: o.fix.trim().slice(0, 400) });
  }
  return out;
}

export function parseRevisedStrings(text: string): string[] | null {
  const arr = firstJsonArray(text);
  if (!arr || arr.length === 0) return null;
  const out = arr.slice(0, 8).map((v) => (typeof v === "string" ? v.trim().slice(0, 300) : ""));
  return out.every(Boolean) ? out : null;
}
