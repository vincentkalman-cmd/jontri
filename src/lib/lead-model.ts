/** Lead capture rules: validation, merging repeat visits, and who to remind. Pure — no imports. */

export const LEAD_SOURCES = ["site-score", "checklist", "contact", "signup", "mockup"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LEAD_STATUSES = ["new", "contacted", "booked", "signed_up", "closed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadEvent { at: string; source: LeadSource; summary: string; data: Record<string, unknown> }
export interface LeadInput {
  email: string;
  name?: string;
  phone?: string;
  company?: string;
  website?: string;
  source: LeadSource;
  summary: string;
  data: Record<string, unknown>;
}
export interface LeadRow {
  email: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  website: string | null;
  status: LeadStatus;
  events: LeadEvent[];
  created_at: string;
  last_activity_at: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVENTS_MAX = 30;
const REMIND_AFTER_MS = 48 * 3600_000;
const REMIND_MAX = 50;

export function isLeadStatus(v: unknown): v is LeadStatus {
  return typeof v === "string" && (LEAD_STATUSES as readonly string[]).includes(v);
}

function field(v: unknown, max = 200): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : undefined;
}

export function normalizeLeadInput(raw: unknown): { ok: true; lead: LeadInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Lead is missing." };
  const r = raw as Record<string, unknown>;
  const email = typeof r.email === "string" ? r.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL.test(email)) return { ok: false, error: "Invalid email." };
  if (!(LEAD_SOURCES as readonly string[]).includes(r.source as string)) return { ok: false, error: "Unknown source." };
  let data: Record<string, unknown> = {};
  if (r.data && typeof r.data === "object" && !Array.isArray(r.data)) {
    try {
      if (JSON.stringify(r.data).length <= 4096) data = r.data as Record<string, unknown>;
    } catch {
      data = {};
    }
  }
  return {
    ok: true,
    lead: {
      email,
      name: field(r.name),
      phone: field(r.phone),
      company: field(r.company),
      website: field(r.website),
      source: r.source as LeadSource,
      summary: typeof r.summary === "string" ? r.summary.trim().slice(0, 300) : "",
      data,
    },
  };
}

function nextStatus(prev: LeadStatus | undefined, source: LeadSource): LeadStatus {
  if (source === "signup") return "signed_up";
  if (!prev || prev === "closed") return "new";
  return prev;
}

export function mergeLead(existing: LeadRow | null, input: LeadInput, nowIso: string): LeadRow {
  const event: LeadEvent = { at: nowIso, source: input.source, summary: input.summary, data: input.data };
  return {
    email: input.email,
    name: input.name ?? existing?.name ?? null,
    phone: input.phone ?? existing?.phone ?? null,
    company: input.company ?? existing?.company ?? null,
    website: input.website ?? existing?.website ?? null,
    status: nextStatus(existing?.status, input.source),
    events: [event, ...(existing?.events || [])].slice(0, EVENTS_MAX),
    created_at: existing?.created_at || nowIso,
    last_activity_at: nowIso,
  };
}

export function leadsToRemind<T extends { status: string; created_at: string }>(leads: T[], nowMs: number): T[] {
  return leads
    .filter((l) => l.status === "new" && nowMs - Date.parse(l.created_at) >= REMIND_AFTER_MS)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(0, REMIND_MAX);
}
