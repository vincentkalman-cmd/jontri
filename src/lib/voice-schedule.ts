/** AI receptionist answering schedule: types, validation, and the answer-now decision. Pure — no imports. */

export type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type DayHours = { open: boolean; start: string; end: string };
export type WeekHours = Record<Day, DayHours>;
export type ScheduleMode = "always" | "closed" | "custom";
export interface HistoryEntry { at: string; by: "owner" | "client"; summary: string }
export interface VoiceSchedule {
  mode: ScheduleMode;
  timezone: string;
  businessHours: WeekHours;
  aiHours: WeekHours;
  offHoursNumber: string;
  history: HistoryEntry[];
}

export const DAYS: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const DAY_LABELS: Record<Day, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
export const US_TIMEZONES = [
  { id: "America/New_York", label: "Eastern" },
  { id: "America/Chicago", label: "Central" },
  { id: "America/Denver", label: "Mountain" },
  { id: "America/Phoenix", label: "Arizona" },
  { id: "America/Los_Angeles", label: "Pacific" },
  { id: "America/Anchorage", label: "Alaska" },
  { id: "Pacific/Honolulu", label: "Hawaii" },
];
const MODES: ScheduleMode[] = ["always", "closed", "custom"];
const FALLBACK_TZ = "America/Denver";
const HISTORY_MAX = 20;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function week(open: DayHours, closed: DayHours): WeekHours {
  return { mon: { ...open }, tue: { ...open }, wed: { ...open }, thu: { ...open }, fri: { ...open }, sat: { ...closed }, sun: { ...closed } };
}

/**
 * Area codes that are premium-rate or outside the US/Canada (Caribbean and Atlantic NANP members bill as
 * international). Calls are forwarded on Jontri's account, so these are refused (toll-fraud guard).
 */
const BLOCKED_AREA_CODES = new Set([
  "900", "976",
  "242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721",
  "758", "767", "784", "809", "829", "849", "868", "869", "876",
]);

export function toE164Us(raw: string): string | null {
  const d = (raw || "").replace(/\D/g, "");
  const ten = d.length === 10 ? d : d.length === 11 && d.startsWith("1") ? d.slice(1) : "";
  if (!/^[2-9]\d\d[2-9]\d{6}$/.test(ten)) return null; // NANP: area code and exchange start with 2-9
  const area = ten.slice(0, 3);
  if (area[1] === "1" && area[2] === "1") return null; // N11 service codes (411, 911…)
  if (BLOCKED_AREA_CODES.has(area)) return null;
  return `+1${ten}`;
}

export function defaultSchedule(timezone?: string, offHoursNumber?: string): VoiceSchedule {
  const hours = week({ open: true, start: "08:00", end: "17:00" }, { open: false, start: "08:00", end: "17:00" });
  return {
    mode: "always",
    timezone: validZone(timezone) ? timezone : FALLBACK_TZ,
    businessHours: hours,
    aiHours: week(hours.mon, hours.sat),
    offHoursNumber: (offHoursNumber && toE164Us(offHoursNumber)) || "",
    history: [],
  };
}

function readWeek(v: unknown): WeekHours | string {
  if (!v || typeof v !== "object") return "Hours are missing.";
  const out = {} as WeekHours;
  for (const day of DAYS) {
    const h = (v as Record<string, unknown>)[day] as Record<string, unknown> | undefined;
    if (!h || typeof h !== "object") return `Hours for ${DAY_LABELS[day]} are missing.`;
    const open = h.open === true;
    const start = typeof h.start === "string" ? h.start : "";
    const end = typeof h.end === "string" ? h.end : "";
    if (!TIME.test(start) || !TIME.test(end)) return `Enter ${DAY_LABELS[day]}'s times as HH:MM.`;
    if (open && start === end) return `${DAY_LABELS[day]}'s start and end time can't be the same.`;
    out[day] = { open, start, end };
  }
  return out;
}

export function validateSchedule(raw: unknown): { ok: true; schedule: Omit<VoiceSchedule, "history"> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Schedule is missing." };
  const r = raw as Record<string, unknown>;
  if (!MODES.includes(r.mode as ScheduleMode)) return { ok: false, error: "Choose when the AI answers." };
  if (!validZone(r.timezone)) return { ok: false, error: "Choose a valid time zone." };
  const businessHours = readWeek(r.businessHours);
  if (typeof businessHours === "string") return { ok: false, error: businessHours };
  const aiHours = readWeek(r.aiHours);
  if (typeof aiHours === "string") return { ok: false, error: aiHours };
  const mode = r.mode as ScheduleMode;
  const rawNumber = typeof r.offHoursNumber === "string" ? r.offHoursNumber.trim() : "";
  const number = rawNumber ? toE164Us(rawNumber) : "";
  if (number === null) return { ok: false, error: "Enter a valid US phone number for off-hours calls." };
  if (mode !== "always" && !number) return { ok: false, error: "Add the phone number that should ring when the AI isn't answering." };
  return { ok: true, schedule: { mode, timezone: r.timezone as string, businessHours, aiHours, offHoursNumber: number } };
}

export function readSchedule(stored: unknown): VoiceSchedule | null {
  const v = validateSchedule(stored);
  if (!v.ok) return null;
  const rawHistory = Array.isArray((stored as Record<string, unknown>).history) ? ((stored as Record<string, unknown>).history as unknown[]) : [];
  const history = rawHistory
    .filter((h): h is HistoryEntry => {
      const e = h as Record<string, unknown>;
      return !!e && typeof e.at === "string" && (e.by === "owner" || e.by === "client") && typeof e.summary === "string";
    })
    .slice(0, HISTORY_MAX)
    .map((h) => ({ at: h.at.slice(0, 40), by: h.by, summary: h.summary.slice(0, 300) }));
  return { ...v.schedule, history };
}

/** Weekday + minutes since midnight in the given zone. */
function localNow(timezone: string, nowMs: number): { day: Day; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const day = get("weekday").toLowerCase().slice(0, 3) as Day;
  return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Is `minutes` on `day` inside `hours`, counting the previous day's past-midnight range? */
function within(hours: WeekHours, day: Day, minutes: number): boolean {
  const today = hours[day];
  if (today.open) {
    const s = mins(today.start), e = mins(today.end);
    if (s < e ? minutes >= s && minutes < e : minutes >= s) return true;
  }
  const prev = hours[DAYS[(DAYS.indexOf(day) + 6) % 7]];
  if (prev.open && mins(prev.end) < mins(prev.start) && minutes < mins(prev.end)) return true;
  return false;
}

export function aiShouldAnswer(s: Pick<VoiceSchedule, "mode" | "timezone" | "businessHours" | "aiHours">, nowMs: number): boolean {
  if (s.mode === "always") return true;
  const { day, minutes } = localNow(validZone(s.timezone) ? s.timezone : FALLBACK_TZ, nowMs);
  return s.mode === "closed" ? !within(s.businessHours, day, minutes) : within(s.aiHours, day, minutes);
}

function pretty(e164: string): string {
  const d = e164.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e164;
}

export function scheduleSummary(s: Omit<VoiceSchedule, "history">): string {
  if (s.mode === "always") return "AI answers 24/7";
  const when = s.mode === "closed" ? "when the business is closed" : "during custom hours";
  return `AI answers ${when} (${s.timezone}); other calls ring ${pretty(s.offHoursNumber)}`;
}

export function appendHistory(history: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...history].slice(0, HISTORY_MAX);
}

export function routingNeeded(voice: Record<string, unknown>): { phoneNumberId: string; assistantId: string } | null {
  const p = voice.phoneNumberId, a = voice.assistantId;
  return typeof p === "string" && p && typeof a === "string" && a ? { phoneNumberId: p, assistantId: a } : null;
}

/**
 * Who answers an inbound call. The assistant on file wins over the one baked into the server URL,
 * so a recreated assistant keeps working; the URL id is only the fallback.
 */
export function decideInbound(voice: Record<string, unknown>, urlAssistantId: string, nowMs: number): { assistantId: string; transferTo: string } {
  const assistantId = typeof voice.assistantId === "string" && voice.assistantId ? voice.assistantId : urlAssistantId;
  const schedule = readSchedule(voice.schedule);
  if (!schedule || aiShouldAnswer(schedule, nowMs)) return { assistantId, transferTo: "" };
  return { assistantId, transferTo: schedule.offHoursNumber };
}

/** After a redeploy: a scheduled number must be re-pointed when the assistant changed (its URL carries the id). */
export function needsReroute(prevVoice: Record<string, unknown>, nextVoice: Record<string, unknown>): boolean {
  const schedule = readSchedule(nextVoice.schedule);
  if (!schedule || schedule.mode === "always" || !routingNeeded(nextVoice)) return false;
  return prevVoice.assistantId !== nextVoice.assistantId;
}

/** A slow redeploy writes a config read long ago; keep any schedule saved in the meantime. */
export function keepFreshSchedule(config: Record<string, unknown>, freshConfig: Record<string, unknown>): Record<string, unknown> {
  const fresh = freshConfig["voice-agent"] as Record<string, unknown> | undefined;
  if (!fresh || fresh.schedule === undefined) return config;
  const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
  return { ...config, "voice-agent": { ...voice, schedule: fresh.schedule } };
}

export function loopsToBusinessLine(offHoursNumber: string, businessPhone: string): boolean {
  const a = toE164Us(offHoursNumber || "");
  const b = toE164Us(businessPhone || "");
  return Boolean(a && b && a === b);
}
