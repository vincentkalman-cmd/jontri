# AI Voice Agent Answering Schedule — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clients and the owner can set when a client's AI receptionist answers. Outside those hours, calls to the AI number ring an off-hours person.

**Architecture:**
- A pure module (`voice-schedule.ts`) holds the schedule types, validation and the "should the AI answer now?" decision.
- Scheduled clients' Vapi numbers have no assistant attached and point at `POST /api/vapi/inbound?c=<slug>&a=<assistantId>`.
- That route answers each `assistant-request` with the assistant or with a transfer. It fails open to the assistant using the `a` query parameter.
- One server helper (`schedule-store.ts`) saves a schedule and re-points the Vapi number. Both the owner route and the portal route use it, and so does `ScheduleEditor`, shared by the dashboard and the portal.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4 tokens, Supabase (service role), Vapi REST API, Node 24 test runner.

**Spec:** `docs/superpowers/specs/2026-11-28-voice-schedule-design.md`

## Global Constraints

- **Tests:** run them with `npm test` (`node --test "src/**/*.test.ts"`).
  - A module that has tests may import only `node:*` builtins or `import type`.
  - Tests import siblings with a `.ts` extension, for example `./voice-schedule.ts`.
  - App code imports with `@/lib/...` and no extension.
- **Storage:** the schedule lives at `client_configs.config["voice-agent"].schedule`. No database migration.
- **Modes:** `"always" | "closed" | "custom"`. Days: `"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun"`. Times are `"HH:MM"` in 24-hour format. `end < start` means the range runs past midnight.
- **Defaults:**
  - Mode `always`.
  - Time zone: the browser's, else `America/Denver`.
  - Hours: Mon–Fri `08:00`–`17:00` open, Sat and Sun closed.
  - Off-hours number: from `config["voice-agent"].transferNumber`.
- **Off-hours number:** a US number stored in E.164 form (`+1XXXXXXXXXX`). It is required unless the mode is `always`.
- **History:** newest first, at most 20 entries, `by: "owner" | "client"`. Incoming requests can never set history.
- **Inbound route:**
  - Must always respond within 2.5 s (Vapi's hard limit is 7.5 s, after which it ends the call).
  - On any internal failure it replies `{ assistantId: a }`.
  - It logs the slug only, never caller numbers.
- **Shared secret:** the inbound secret is HMAC-SHA256 of `"vapi-inbound-v1"` keyed with `JWT_SECRET || ADMIN_PASSWORD`. No new environment variable. It is sent by Vapi as the header `x-jontri-secret`.
- **Portal save:** rate-limited to 10 per 10 minutes. An invalid token returns 404.
- **Frontend rules** (CLAUDE.md):
  - No `transition-all`.
  - Every clickable element has hover, focus-visible and active states.
  - Do two rounds of screenshots (desktop and 390 px mobile) before any push.
  - The portal is public-facing, so screenshots go to the owner before pushing.
- **Deploying:** never push without the owner's explicit "push". Never run `next build` while the dev server is running. The Jontri dev server runs on port 3100, because 3000 belongs to LiftLog.

## Review Focus

1. **Overnight custom ranges and the Sunday→Monday wrap.** A range like `sun 22:00–06:00` must count as AI hours at Mon 03:00. Tested in Task 1 (`aiShouldAnswer` overnight test).
2. **Missing or corrupt stored schedule.**
   - The inbound route treats it as `always` and the AI answers.
   - The editors load defaults instead of crashing.
   - Tested in Task 1 (`readSchedule` returns null for garbage) and Task 2 (`decideInbound` with a null schedule).
3. **The schedule saves but the Vapi update fails.** The owner or client sees "Saved, but the phone line didn't update", and pressing Save again retries. The API shape is tested in Task 4 (`routingNeeded`); the UI message is in Task 5.
4. **Switching back to 24/7 must re-attach the assistant to the number.** Otherwise the number depends on jontri.com for no reason. Tested in Task 2 (`phoneRoutingPatch("always")` includes `assistantId`).
5. **Off-hours number equals the business line.** Both editors warn but still allow saving. Tested in Task 1 (`loopsToBusinessLine`).

---

### Task 1: Pure schedule module

**Files:**
- Create: `src/lib/voice-schedule.ts`
- Test: `src/lib/voice-schedule.test.ts`

**Interfaces:**
- Produces:
  - `type Day`, `type DayHours = { open: boolean; start: string; end: string }`, `type WeekHours = Record<Day, DayHours>`, `type ScheduleMode = "always" | "closed" | "custom"`
  - `interface HistoryEntry { at: string; by: "owner" | "client"; summary: string }`
  - `interface VoiceSchedule { mode; timezone; businessHours: WeekHours; aiHours: WeekHours; offHoursNumber: string; history: HistoryEntry[] }`
  - `DAYS: Day[]`, `DAY_LABELS: Record<Day,string>`, `US_TIMEZONES: { id: string; label: string }[]`
  - `defaultSchedule(timezone?: string, offHoursNumber?: string): VoiceSchedule`
  - `toE164Us(raw: string): string | null`
  - `validateSchedule(raw: unknown): { ok: true; schedule: Omit<VoiceSchedule,"history"> } | { ok: false; error: string }`
  - `readSchedule(stored: unknown): VoiceSchedule | null` (validates a stored value and keeps a sanitized history)
  - `aiShouldAnswer(s: Pick<VoiceSchedule,"mode"|"timezone"|"businessHours"|"aiHours">, nowMs: number): boolean`
  - `scheduleSummary(s: Omit<VoiceSchedule,"history">): string`
  - `appendHistory(history: HistoryEntry[], entry: HistoryEntry): HistoryEntry[]`
  - `loopsToBusinessLine(offHoursNumber: string, businessPhone: string): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/voice-schedule.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultSchedule, validateSchedule, readSchedule, aiShouldAnswer, scheduleSummary,
  appendHistory, loopsToBusinessLine, toE164Us, DAYS,
} from "./voice-schedule.ts";

const base = defaultSchedule("America/Denver", "+17205550100");

test("defaults: 24/7, Mon-Fri 8-5, given zone and number", () => {
  assert.equal(base.mode, "always");
  assert.equal(base.timezone, "America/Denver");
  assert.deepEqual(base.businessHours.mon, { open: true, start: "08:00", end: "17:00" });
  assert.equal(base.businessHours.sat.open, false);
  assert.deepEqual(base.aiHours, base.businessHours);
  assert.equal(base.offHoursNumber, "+17205550100");
  assert.deepEqual(DAYS, ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
  assert.equal(defaultSchedule("Not/AZone").timezone, "America/Denver");
});

test("US numbers normalize to E.164", () => {
  assert.equal(toE164Us("(720) 555-0100"), "+17205550100");
  assert.equal(toE164Us("1-720-555-0100"), "+17205550100");
  assert.equal(toE164Us("555-0100"), null);
  assert.equal(toE164Us("+44 20 7946 0958"), null);
});

test("'always' answers at any time", () => {
  assert.equal(aiShouldAnswer(base, Date.parse("2026-11-29T09:00:00Z")), true);
});

test("'closed' preset: AI answers outside business hours, in the client's zone, across DST", () => {
  const s = { ...base, mode: "closed" as const };
  // Mon 2026-03-09 is after the March 8 DST change: 15:00Z = 09:00 MDT -> business open -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-03-09T15:00:00Z")), false);
  // Fri 2026-03-06 before DST: 14:30Z = 07:30 MST -> before opening -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-03-06T14:30:00Z")), true);
  // Fri 2026-10-30 (MDT): 14:30Z = 08:30 -> open -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-10-30T14:30:00Z")), false);
  // Mon 2026-11-02 after the Nov 1 change: 14:30Z = 07:30 MST -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-02T14:30:00Z")), true);
  // Saturday noon Denver -> closed day -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-28T19:00:00Z")), true);
  // End time is exclusive: 17:00 MST Mon = 00:00Z Tue -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-03T00:00:00Z")), true);
});

test("'custom' hours, including a range that runs past midnight and wraps Sunday->Monday", () => {
  const night = { open: true, start: "22:00", end: "06:00" };
  const off = { open: false, start: "08:00", end: "17:00" };
  const s = {
    ...base,
    mode: "custom" as const,
    aiHours: { mon: off, tue: off, wed: off, thu: off, fri: off, sat: off, sun: night },
  };
  // Sun 2026-11-29 23:00 MST = Mon 06:00Z -> inside Sunday's night range
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T06:00:00Z")), true);
  // Mon 03:00 MST = 10:00Z -> still Sunday's overnight range
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T10:00:00Z")), true);
  // Mon 07:00 MST = 14:00Z -> past 06:00 -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T14:00:00Z")), false);
  // Sun 21:00 MST = Mon 04:00Z -> before 22:00 -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T04:00:00Z")), false);
});

test("validation: good input is normalized, bad input is rejected with a plain message", () => {
  const ok = validateSchedule({ ...base, mode: "closed", offHoursNumber: "(720) 555-0100", extra: "x", history: [{ by: "owner" }] });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.schedule.offHoursNumber, "+17205550100");
    assert.equal("extra" in ok.schedule, false);
    assert.equal("history" in ok.schedule, false, "callers can't set history");
  }
  assert.equal(validateSchedule({ ...base, mode: "sometimes" }).ok, false);
  assert.equal(validateSchedule({ ...base, timezone: "Mars/Base" }).ok, false);
  assert.equal(validateSchedule({ ...base, mode: "custom", offHoursNumber: "" }).ok, false, "off-hours number required");
  assert.equal(validateSchedule({ ...base, mode: "always", offHoursNumber: "" }).ok, true, "not required for 24/7");
  const badTime = { ...base.businessHours, mon: { open: true, start: "8am", end: "17:00" } };
  assert.equal(validateSchedule({ ...base, businessHours: badTime }).ok, false);
  const same = { ...base.businessHours, mon: { open: true, start: "09:00", end: "09:00" } };
  assert.equal(validateSchedule({ ...base, businessHours: same }).ok, false);
  const r = validateSchedule({ ...base, mode: "custom", offHoursNumber: "nope" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /phone number/i);
  assert.equal(validateSchedule(null).ok, false);
});

test("readSchedule: stored garbage -> null; stored valid -> sanitized with capped history", () => {
  assert.equal(readSchedule(undefined), null);
  assert.equal(readSchedule({ mode: "custom" }), null);
  const history = Array.from({ length: 25 }, (_, i) => ({ at: `2026-11-28T00:00:${String(i).padStart(2, "0")}Z`, by: "owner", summary: `s${i}` }));
  const s = readSchedule({ ...base, history: [...history, { at: 1, by: "hacker", summary: "<b>" }] });
  assert.ok(s);
  assert.equal(s!.history.length, 20);
  assert.ok(s!.history.every((h) => h.by === "owner" || h.by === "client"));
});

test("history is newest-first and capped at 20", () => {
  let h: ReturnType<typeof appendHistory> = [];
  for (let i = 0; i < 22; i++) h = appendHistory(h, { at: `t${i}`, by: "client", summary: `s${i}` });
  assert.equal(h.length, 20);
  assert.equal(h[0].summary, "s21");
});

test("summary reads like a sentence", () => {
  assert.match(scheduleSummary(base), /24\/7/);
  assert.match(scheduleSummary({ ...base, mode: "closed" }), /when the business is closed.*\(720\) 555-0100/);
  assert.match(scheduleSummary({ ...base, mode: "custom" }), /custom hours/);
});

test("loop warning when off-hours number is the business line", () => {
  assert.equal(loopsToBusinessLine("+17205550100", "(720) 555-0100"), true);
  assert.equal(loopsToBusinessLine("+13035550100", "(720) 555-0100"), false);
  assert.equal(loopsToBusinessLine("", "(720) 555-0100"), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module ... voice-schedule.ts`.

- [ ] **Step 3: Implement**

```ts
// src/lib/voice-schedule.ts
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

export function toE164Us(raw: string): string | null {
  const d = (raw || "").replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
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

export function loopsToBusinessLine(offHoursNumber: string, businessPhone: string): boolean {
  const a = toE164Us(offHoursNumber || "");
  const b = toE164Us(businessPhone || "");
  return Boolean(a && b && a === b);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: all pass. Count = the previous total + 10.

- [ ] **Step 5: Commit**

```bash
git add src/lib/voice-schedule.ts src/lib/voice-schedule.test.ts
git commit -m "Voice schedule: types, validation, time-zone-aware answer decision"
```

---

### Task 2: Vapi routing helpers, inbound decision, and the shared secret

**Files:**
- Modify: `src/lib/vapi.ts` (add at the end)
- Create: `src/lib/inbound-secret.ts`
- Test: `src/lib/provision-helpers.test.ts` (append), `src/lib/inbound-secret.test.ts`

**Interfaces:**
- Consumes: `aiShouldAnswer`, `VoiceSchedule` from Task 1. Import them as a **type only** into `vapi.ts`, and pass the decision in as a boolean so `vapi.ts` stays import-free.
- Produces:
  - `inboundServerUrl(origin: string, slug: string, assistantId: string): string`
  - `phoneRoutingPatch(mode: "always" | "closed" | "custom", assistantId: string, serverUrl: string, secret: string): Record<string, unknown>`
  - `applyPhoneRouting(apiKey: string, phoneNumberId: string, patch: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }>`
  - `inboundReply(answer: boolean, assistantId: string, offHoursNumber: string): Record<string, unknown>`
  - `inboundSecret(key: string): string`, `secretMatches(given: string | null, key: string): boolean` (in `inbound-secret.ts`, uses `node:crypto`)

- [ ] **Step 1: Write the failing tests**

Append to `src/lib/provision-helpers.test.ts`. Extend the existing import from `./vapi.ts` with `inboundServerUrl, phoneRoutingPatch, applyPhoneRouting, inboundReply`.

```ts
test("inbound server URL carries slug and assistant for fail-open", () => {
  assert.equal(
    inboundServerUrl("https://jontri.com/", "haul-hero", "asst_1"),
    "https://jontri.com/api/vapi/inbound?c=haul-hero&a=asst_1",
  );
});

test("phone routing: 24/7 re-attaches the assistant; schedules detach it and point at our server", () => {
  const always = phoneRoutingPatch("always", "asst_1", "https://x/api/vapi/inbound?c=a&a=asst_1", "sek");
  assert.equal(always.assistantId, "asst_1");
  assert.equal(always.server, null);
  for (const mode of ["closed", "custom"] as const) {
    const p = phoneRoutingPatch(mode, "asst_1", "https://x/api/vapi/inbound?c=a&a=asst_1", "sek") as { assistantId: unknown; server: { url: string; headers: Record<string, string> } };
    assert.equal(p.assistantId, null);
    assert.equal(p.server.url, "https://x/api/vapi/inbound?c=a&a=asst_1");
    assert.equal(p.server.headers["x-jontri-secret"], "sek");
  }
});

test("applyPhoneRouting PATCHes the number and reports Vapi errors", async () => {
  const orig = globalThis.fetch;
  let seen: { url: string; method: string; body: unknown } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, method: String(init.method), body: JSON.parse(String(init.body)) };
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await applyPhoneRouting("key", "pn_1", { assistantId: "a" }), { ok: true });
    assert.equal(seen!.url, "https://api.vapi.ai/phone-number/pn_1");
    assert.equal(seen!.method, "PATCH");
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: "bad server" }), { status: 400 })) as typeof fetch;
    assert.deepEqual(await applyPhoneRouting("key", "pn_1", {}), { ok: false, error: "bad server" });
  } finally {
    globalThis.fetch = orig;
  }
});

test("inbound reply: AI answers, or the call is transferred to the off-hours number", () => {
  assert.deepEqual(inboundReply(true, "asst_1", "+17205550100"), { assistantId: "asst_1" });
  assert.deepEqual(inboundReply(false, "asst_1", "+17205550100"), { destination: { type: "number", number: "+17205550100" } });
  assert.deepEqual(inboundReply(false, "asst_1", ""), { assistantId: "asst_1" }, "no number -> AI answers");
});
```

```ts
// src/lib/inbound-secret.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { inboundSecret, secretMatches } from "./inbound-secret.ts";

test("inbound secret is stable per key and checked in constant time", () => {
  const a = inboundSecret("key-1");
  assert.equal(a, inboundSecret("key-1"));
  assert.notEqual(a, inboundSecret("key-2"));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(secretMatches(a, "key-1"), true);
  assert.equal(secretMatches(a, "key-2"), false);
  assert.equal(secretMatches(null, "key-1"), false);
  assert.equal(secretMatches("short", "key-1"), false);
  assert.equal(secretMatches(a, ""), false, "no key configured -> nothing matches");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with missing exports and a missing module.

- [ ] **Step 3: Implement**

Append to `src/lib/vapi.ts`:

```ts
/** Where Vapi asks "who answers?" for a scheduled number. `a` lets us fail open without the database. */
export function inboundServerUrl(origin: string, slug: string, assistantId: string): string {
  return `${origin.replace(/\/+$/, "")}/api/vapi/inbound?c=${encodeURIComponent(slug)}&a=${encodeURIComponent(assistantId)}`;
}

/** PATCH body for /phone-number/{id}: 24/7 answers directly; schedules route each call through jontri.com. */
export function phoneRoutingPatch(mode: "always" | "closed" | "custom", assistantId: string, serverUrl: string, secret: string): Record<string, unknown> {
  if (mode === "always") return { assistantId, server: null };
  return { assistantId: null, server: { url: serverUrl, timeoutSeconds: 5, headers: { "x-jontri-secret": secret } } };
}

export async function applyPhoneRouting(apiKey: string, phoneNumberId: string, patch: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${VAPI_BASE}/phone-number/${encodeURIComponent(phoneNumberId)}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => ({}));
    const msg = Array.isArray(data.message) ? data.message.join("; ") : data.message || data.error || `HTTP ${res.status}`;
    return { ok: false, error: String(msg) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error" };
  }
}

/** Reply to Vapi's assistant-request. Shape of the transfer reply is confirmed live in Task 6. */
export function inboundReply(answer: boolean, assistantId: string, offHoursNumber: string): Record<string, unknown> {
  if (answer || !offHoursNumber) return { assistantId };
  return { destination: { type: "number", number: offHoursNumber } };
}
```

```ts
// src/lib/inbound-secret.ts
/** Shared secret Vapi sends on assistant-requests. Derived from the session secret: no extra env var. */
import { createHmac, timingSafeEqual } from "node:crypto";

export function inboundSecret(key: string): string {
  return createHmac("sha256", key).update("vapi-inbound-v1").digest("hex");
}

export function secretMatches(given: string | null, key: string): boolean {
  if (!key || !given) return false;
  const want = Buffer.from(inboundSecret(key));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/vapi.ts src/lib/inbound-secret.ts src/lib/inbound-secret.test.ts src/lib/provision-helpers.test.ts
git commit -m "Vapi routing helpers, inbound reply, shared inbound secret"
```

---

### Task 3: Inbound route (`POST /api/vapi/inbound`)

**Files:**
- Create: `src/app/api/vapi/inbound/route.ts`

**Interfaces:**
- Consumes: `secretMatches` (Task 2), `readSchedule`, `aiShouldAnswer` (Task 1), `inboundReply` (Task 2), `getSupabaseAdmin`.
- Produces: an HTTP endpoint used only by Vapi. It is not under `/api/clients`, so the middleware leaves it public, which is correct: its protection is the secret.

- [ ] **Step 1: Implement**

```ts
// src/app/api/vapi/inbound/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { secretMatches } from "@/lib/inbound-secret";
import { readSchedule, aiShouldAnswer } from "@/lib/voice-schedule";
import { inboundReply } from "@/lib/vapi";

const BUDGET_MS = 2500;

// POST /api/vapi/inbound?c=<slug>&a=<assistantId> — Vapi asks who should answer a scheduled number.
// Always replies in time; any failure on our side lets the AI answer (fail open).
export async function POST(request: NextRequest) {
  const key = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD || "";
  if (!secretMatches(request.headers.get("x-jontri-secret"), key)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const slug = request.nextUrl.searchParams.get("c") || "";
  const assistantId = request.nextUrl.searchParams.get("a") || "";
  const body = await request.json().catch(() => null);
  if (body?.message?.type !== "assistant-request") return NextResponse.json({});
  if (!assistantId) return NextResponse.json({ error: "No assistant configured" }, { status: 400 });

  const decide = async () => {
    const { data, error } = await getSupabaseAdmin().from("client_configs").select("config").eq("slug", slug).maybeSingle();
    if (error || !data) throw new Error(error?.message || "client not found");
    const voice = ((data.config || {}) as Record<string, unknown>)["voice-agent"] as Record<string, unknown> | undefined;
    const schedule = readSchedule(voice?.schedule);
    if (!schedule) return inboundReply(true, assistantId, "");
    return inboundReply(aiShouldAnswer(schedule, Date.now()), assistantId, schedule.offHoursNumber);
  };
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("budget exceeded")), BUDGET_MS));

  try {
    return NextResponse.json(await Promise.race([decide(), timeout]));
  } catch (e) {
    console.error(`vapi inbound fail-open for ${slug}:`, e instanceof Error ? e.message : e);
    return NextResponse.json(inboundReply(true, assistantId, ""));
  }
}
```

- [ ] **Step 2: Typecheck and run tests**

Run: `npx tsc --noEmit -p . && npm test`
Expected: no type errors; all tests pass.

- [ ] **Step 3: Local smoke test.** Start the dev server with `npx next dev -p 3100` in the background, then:

```bash
curl -s -w " [%{http_code}]\n" -X POST "http://localhost:3100/api/vapi/inbound?c=jontri-voice-test&a=asst_x" -H "Content-Type: application/json" -d '{"message":{"type":"assistant-request"}}'
```

Expected: `{"error":"Unauthorized"} [401]` (no secret).

Then run a one-off node script that computes the secret from `.env.local`'s `JWT_SECRET` or `ADMIN_PASSWORD` (don't print it) and sends it in the `x-jontri-secret` header.
Expected: `{"assistantId":"asst_x"} [200]`. The test client has no schedule, so the AI answers.

If `.env.local` has neither variable, record a Ruling, skip the second call, and rely on the Task 6 live check.

- [ ] **Step 4: Commit**

```bash
git add src/app/api/vapi/inbound/route.ts
git commit -m "Inbound route: answer-or-transfer per schedule, fail open to the AI"
```

---

### Task 4: Saving a schedule (store helper, owner and portal routes, phone-number hook)

**Files:**
- Create: `src/lib/schedule-store.ts` (server only, uses Supabase)
- Create: `src/app/api/clients/[slug]/schedule/route.ts`
- Create: `src/app/api/portal/[token]/schedule/route.ts`
- Modify: `src/app/api/clients/[slug]/phone-number/route.ts` (after a number is bought)
- Modify: `src/lib/voice-schedule.ts` + its test (add `routingNeeded`)

**Interfaces:**
- Consumes: Tasks 1 and 2. Also `resolveVapiKey(voice)` from `vapi.ts`, and `inboundSecret` from `inbound-secret.ts`.
- Produces:
  - `routingNeeded(voice: Record<string, unknown>): { phoneNumberId: string; assistantId: string } | null` (pure, in `voice-schedule.ts`)
  - `saveSchedule(slug: string, raw: unknown, by: "owner" | "client", origin: string): Promise<{ status: 200 | 400 | 404 | 500 | 502; body: { schedule?: VoiceSchedule; error?: string; routing?: "applied" | "not-needed" | "failed" } }>`
  - `applyScheduleRouting(slug: string, voice: Record<string, unknown>, schedule: Pick<VoiceSchedule,"mode">, origin: string): Promise<{ ok: true; routing: "applied" | "not-needed" } | { ok: false; error: string }>`
  - `PUT /api/clients/<slug>/schedule` and `PUT /api/portal/<token>/schedule`. Both take a JSON schedule body and return the `saveSchedule` body.

- [ ] **Step 1: Write the failing test** (append to `src/lib/voice-schedule.test.ts` and extend its import with `routingNeeded`)

```ts
test("routing is only needed once the client has both a phone number and an assistant", () => {
  assert.equal(routingNeeded({}), null);
  assert.equal(routingNeeded({ assistantId: "a" }), null);
  assert.equal(routingNeeded({ phoneNumberId: "p" }), null);
  assert.deepEqual(routingNeeded({ phoneNumberId: "p", assistantId: "a" }), { phoneNumberId: "p", assistantId: "a" });
  assert.equal(routingNeeded({ phoneNumberId: 5, assistantId: "a" }), null);
});
```

- [ ] **Step 2: Run it and verify it fails.** `npm test` → FAIL (`routingNeeded` is not exported).

- [ ] **Step 3: Implement `routingNeeded`** (append to `voice-schedule.ts`):

```ts
export function routingNeeded(voice: Record<string, unknown>): { phoneNumberId: string; assistantId: string } | null {
  const p = voice.phoneNumberId, a = voice.assistantId;
  return typeof p === "string" && p && typeof a === "string" && a ? { phoneNumberId: p, assistantId: a } : null;
}
```

Run `npm test` → PASS.

- [ ] **Step 4: Implement the store helper**

```ts
// src/lib/schedule-store.ts
import { getSupabaseAdmin } from "@/lib/supabase";
import { validateSchedule, readSchedule, appendHistory, scheduleSummary, routingNeeded, type VoiceSchedule } from "@/lib/voice-schedule";
import { resolveVapiKey, inboundServerUrl, phoneRoutingPatch, applyPhoneRouting } from "@/lib/vapi";
import { inboundSecret } from "@/lib/inbound-secret";

type Result = { status: 200 | 400 | 404 | 500 | 502; body: { schedule?: VoiceSchedule; error?: string; routing?: "applied" | "not-needed" | "failed" } };

/** Point the client's Vapi number at the AI (24/7) or at our inbound route (scheduled). */
export async function applyScheduleRouting(
  slug: string,
  voice: Record<string, unknown>,
  schedule: Pick<VoiceSchedule, "mode">,
  origin: string,
): Promise<{ ok: true; routing: "applied" | "not-needed" } | { ok: false; error: string }> {
  const ids = routingNeeded(voice);
  if (!ids) return { ok: true, routing: "not-needed" };
  const apiKey = resolveVapiKey(voice);
  const key = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD || "";
  if (!apiKey) return { ok: false, error: "VAPI_API_KEY isn't set." };
  if (!key && schedule.mode !== "always") return { ok: false, error: "JWT_SECRET isn't set, so calls can't be verified." };
  const patch = phoneRoutingPatch(schedule.mode, ids.assistantId, inboundServerUrl(origin, slug, ids.assistantId), key ? inboundSecret(key) : "");
  const r = await applyPhoneRouting(apiKey, ids.phoneNumberId, patch);
  return r.ok ? { ok: true, routing: "applied" } : { ok: false, error: r.error };
}

export async function saveSchedule(slug: string, raw: unknown, by: "owner" | "client", origin: string): Promise<Result> {
  const v = validateSchedule(raw);
  if (!v.ok) return { status: 400, body: { error: v.error } };

  const supabase = getSupabaseAdmin();
  // Re-read right before writing so other config changes made meanwhile are kept.
  const { data: row, error: readError } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  if (readError) return { status: 500, body: { error: "Couldn't load the client's settings." } };
  if (!row) return { status: 404, body: { error: "Client not found" } };
  const config = (row.config || {}) as Record<string, unknown>;
  const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
  const previous = readSchedule(voice.schedule);
  const schedule: VoiceSchedule = {
    ...v.schedule,
    history: appendHistory(previous?.history || [], { at: new Date().toISOString(), by, summary: scheduleSummary(v.schedule) }),
  };
  config["voice-agent"] = { ...voice, schedule };
  const { error } = await supabase.from("client_configs").upsert({ slug, config, updated_at: new Date().toISOString() });
  if (error) return { status: 500, body: { error: "Couldn't save the schedule. Try again." } };

  const routed = await applyScheduleRouting(slug, voice, schedule, origin);
  if (!routed.ok) {
    console.error(`schedule routing failed for ${slug}:`, routed.error);
    return { status: 502, body: { schedule, routing: "failed", error: "Saved, but the phone line didn't update. Press Save again to retry." } };
  }
  return { status: 200, body: { schedule, routing: routed.routing } };
}
```

- [ ] **Step 5: Implement the two routes**

```ts
// src/app/api/clients/[slug]/schedule/route.ts  (admin: protected by middleware via /api/clients)
import { NextRequest, NextResponse } from "next/server";
import { saveSchedule } from "@/lib/schedule-store";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const raw = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await saveSchedule(slug, raw, "owner", origin);
  return NextResponse.json(r.body, { status: r.status });
}
```

```ts
// src/app/api/portal/[token]/schedule/route.ts  (client, via private portal token)
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { saveSchedule } from "@/lib/schedule-store";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: client } = await getSupabaseAdmin().from("clients").select("slug, services").eq("portal_token", token).maybeSingle();
  if (!client || !client.services?.["voice-agent"]) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const raw = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await saveSchedule(client.slug, raw, "client", origin);
  return NextResponse.json(r.body, { status: r.status });
}
```

- [ ] **Step 6: Hook into buying a number.** In `src/app/api/clients/[slug]/phone-number/route.ts`, add the import

```ts
import { readSchedule } from "@/lib/voice-schedule";
import { applyScheduleRouting } from "@/lib/schedule-store";
```

then insert this after `await tickNumberItem(slug);`:

```ts
  // A schedule saved before the number existed takes effect now (buying attaches the assistant directly).
  if (plan.action === "buy") {
    const schedule = readSchedule(voice.schedule);
    if (schedule && schedule.mode !== "always") {
      const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
      const routed = await applyScheduleRouting(slug, { ...voice, phoneNumberId: r.id }, schedule, origin);
      if (!routed.ok) console.error(`phone-number: schedule routing failed for ${slug}:`, routed.error);
    }
  }
```

- [ ] **Step 7: Typecheck and test.** `npx tsc --noEmit -p . && npm test` → clean and all pass.

- [ ] **Step 8: Local check of validation through the portal route** (dev server on 3100; the test client's token is `9IZHKzK4NUSYukxFYUQxwC1tJjVhOHPY`):

```bash
curl -s -w " [%{http_code}]\n" -X PUT http://localhost:3100/api/portal/9IZHKzK4NUSYukxFYUQxwC1tJjVhOHPY/schedule -H "Content-Type: application/json" -d '{"mode":"custom"}'
curl -s -w " [%{http_code}]\n" -X PUT http://localhost:3100/api/portal/short/schedule -H "Content-Type: application/json" -d '{}'
```

Expected: `400` with an "Hours are missing."-style message, then `404`. Don't send a valid schedule locally: with no `VAPI_API_KEY` locally, routing reports `failed`, which is expected.

- [ ] **Step 9: Commit**

```bash
git add src/lib/schedule-store.ts src/lib/voice-schedule.ts src/lib/voice-schedule.test.ts "src/app/api/clients/[slug]/schedule/route.ts" "src/app/api/portal/[token]/schedule/route.ts" "src/app/api/clients/[slug]/phone-number/route.ts"
git commit -m "Save schedules (owner + portal) and re-point the Vapi number"
```

---

### Task 5: Schedule editor in the dashboard and portal

**Files:**
- Create: `src/components/ScheduleEditor.tsx` (client component)
- Modify: `src/lib/dashboard-client.ts` (+ test): add `schedule` and `transferNumber`
- Modify: `src/app/api/clients/route.ts` (GET select adds both)
- Modify: `src/app/dashboard/_components/clients/ClientWorkPanel.tsx` (render the editor)
- Modify: `src/app/p/[token]/page.tsx` and `src/app/p/[token]/PortalView.tsx` (pass and render the editor)

**Interfaces:**
- Consumes: everything in `voice-schedule.ts`. The routes `PUT /api/clients/<slug>/schedule` and `PUT /api/portal/<token>/schedule`.
- Produces: `<ScheduleEditor initial={VoiceSchedule | null} fallbackNumber={string} businessPhone={string} saveUrl={string} />`

- [ ] **Step 1: Write the failing dashboard-client test** (append to `src/lib/dashboard-client.test.ts`):

```ts
test("dashboard client carries the stored schedule and transfer number when present", () => {
  const c = toDashboardClient({ slug: "a", stage: "building" }, { schedule: { mode: "closed" }, transferNumber: "+17205550100" });
  assert.deepEqual(c.schedule, { mode: "closed" });
  assert.equal(c.transferNumber, "+17205550100");
  const d = toDashboardClient({ slug: "a" }, { schedule: "junk", transferNumber: 5 });
  assert.equal(d.schedule, undefined);
  assert.equal(d.transferNumber, undefined);
});
```

`npm test` → FAIL.

- [ ] **Step 2: Implement.** In `dashboard-client.ts`:
  - Add `schedule?: Record<string, unknown>; transferNumber?: string;` to `DashboardClient`.
  - Widen `extra` to `{ onboarding?: unknown; phoneNumber?: unknown; schedule?: unknown; transferNumber?: unknown }`.
  - Add to the returned object:

```ts
    schedule: extra.schedule && typeof extra.schedule === "object" ? (extra.schedule as Record<string, unknown>) : undefined,
    transferNumber: typeof extra.transferNumber === "string" && extra.transferNumber ? extra.transferNumber : undefined,
```

In `src/app/api/clients/route.ts` GET, change the config select to:

```ts
    .select('slug, onboarding:config->onboarding, phoneNumber:config->"voice-agent"->>phoneNumber, schedule:config->"voice-agent"->schedule, transferNumber:config->"voice-agent"->>transferNumber');
```

`npm test` → PASS.

- [ ] **Step 3: Build `ScheduleEditor`**

```tsx
// src/components/ScheduleEditor.tsx
"use client";

import { useMemo, useState } from "react";
import {
  DAYS, DAY_LABELS, US_TIMEZONES, defaultSchedule, loopsToBusinessLine,
  type VoiceSchedule, type ScheduleMode, type WeekHours, type Day,
} from "@/lib/voice-schedule";

const PRESETS: { id: ScheduleMode; title: string; sub: string }[] = [
  { id: "always", title: "AI answers 24/7", sub: "Every call to your AI number is answered by the AI." },
  { id: "closed", title: "AI answers when you're closed", sub: "During business hours calls ring your off-hours number; the AI covers nights and weekends." },
  { id: "custom", title: "Custom hours", sub: "Pick exactly when the AI answers each day." },
];
const field = "bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";
const btn = "min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";

export function ScheduleEditor({ initial, fallbackNumber, businessPhone, saveUrl }: { initial: VoiceSchedule | null; fallbackNumber: string; businessPhone: string; saveUrl: string }) {
  const [s, setS] = useState<VoiceSchedule>(() => initial || defaultSchedule(Intl.DateTimeFormat().resolvedOptions().timeZone, fallbackNumber));
  const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const zones = useMemo(() => (US_TIMEZONES.some((z) => z.id === s.timezone) ? US_TIMEZONES : [{ id: s.timezone, label: s.timezone }, ...US_TIMEZONES]), [s.timezone]);
  const hoursKey: "businessHours" | "aiHours" | null = s.mode === "closed" ? "businessHours" : s.mode === "custom" ? "aiHours" : null;
  const loops = s.mode !== "always" && loopsToBusinessLine(s.offHoursNumber, businessPhone);

  function setDay(key: "businessHours" | "aiHours", day: Day, patch: Partial<WeekHours[Day]>) {
    setS((prev) => ({ ...prev, [key]: { ...prev[key], [day]: { ...prev[key][day], ...patch } } }));
  }

  async function save() {
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(saveUrl, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
      const data = await res.json().catch(() => ({}));
      if (data.schedule) setS(data.schedule);
      setStatus(res.ok ? { kind: "ok", text: "Saved. Calls follow this schedule from now on." } : { kind: "err", text: data.error || "Couldn't save. Try again." });
    } catch {
      setStatus({ kind: "err", text: "Network error. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="text-sm font-semibold text-text-primary mb-2">When should the AI answer?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <label key={p.id} className={`block rounded-lg border p-3 cursor-pointer transition-colors hover:border-accent/60 active:opacity-90 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${s.mode === p.id ? "border-accent bg-accent/10" : "border-border"}`}>
              <input type="radio" name="ai-mode" value={p.id} checked={s.mode === p.id} onChange={() => setS({ ...s, mode: p.id })} className="sr-only" />
              <span className="block text-sm font-semibold text-text-primary">{p.title}</span>
              <span className="block text-xs text-text-secondary mt-1">{p.sub}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {hoursKey && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-text-primary">{hoursKey === "businessHours" ? "Your business hours" : "Hours the AI answers"}</p>
          {DAYS.map((day) => {
            const h = s[hoursKey][day];
            return (
              <div key={day} className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2 w-32 cursor-pointer text-text-secondary">
                  <input type="checkbox" checked={h.open} onChange={(e) => setDay(hoursKey, day, { open: e.target.checked })} className="h-4 w-4 accent-[var(--color-accent)] cursor-pointer" />
                  {DAY_LABELS[day]}
                </label>
                {h.open ? (
                  <>
                    <input type="time" aria-label={`${DAY_LABELS[day]} start`} value={h.start} onChange={(e) => setDay(hoursKey, day, { start: e.target.value })} className={field} />
                    <span className="text-text-muted">to</span>
                    <input type="time" aria-label={`${DAY_LABELS[day]} end`} value={h.end} onChange={(e) => setDay(hoursKey, day, { end: e.target.value })} className={field} />
                    {h.end < h.start && <span className="text-xs text-text-muted">(ends next day)</span>}
                  </>
                ) : (
                  <span className="text-text-muted">{hoursKey === "businessHours" ? "Closed: AI answers all day" : "AI off"}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor="sched-tz" className="block text-xs text-text-muted uppercase tracking-wide mb-1">Time zone</label>
          <select id="sched-tz" value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} className={`${field} cursor-pointer`}>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
          </select>
        </div>
        {s.mode !== "always" && (
          <div>
            <label htmlFor="sched-num" className="block text-xs text-text-muted uppercase tracking-wide mb-1">Off-hours calls ring</label>
            <input id="sched-num" type="tel" autoComplete="tel" value={s.offHoursNumber} onChange={(e) => setS({ ...s, offHoursNumber: e.target.value })} placeholder="(555) 123-4567" className={`${field} w-48`} />
          </div>
        )}
      </div>
      {loops && (
        <p role="alert" className="text-sm text-[#FFC48A]">
          This is your business line. If that line forwards every call to your AI number, calls will bounce back and forth. Use a cell phone, or forward only missed calls.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
          {saving ? "Saving…" : "Save schedule"}
        </button>
        {status && <p role="status" className={`text-sm ${status.kind === "ok" ? "text-accent-light" : "text-[#FF9B8A]"}`}>{status.text}</p>}
      </div>

      {s.history.length > 0 && (
        <div>
          <p className="text-xs text-text-muted uppercase tracking-wide mb-1">Recent changes</p>
          <ul className="space-y-1">
            {s.history.slice(0, 5).map((h) => (
              <li key={h.at + h.summary} className="text-xs text-text-secondary">
                {new Date(h.at).toLocaleString()} · {h.by === "owner" ? "Jontri" : "You"}: {h.summary}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
```

The history list says "Jontri"/"You" on the portal. In the dashboard, pass `viewer="owner"` so it shows "You"/"Client". Add a prop `viewer: "owner" | "client"` and use `h.by === viewer ? "You" : viewer === "owner" ? "Client" : "Jontri"`. Make this change in the component above when writing it.

- [ ] **Step 4: Dashboard wiring.** In `ClientWorkPanel.tsx`, import `ScheduleEditor` and `readSchedule`. Add this section before the Checklist section, shown only when the client has a voice agent:

```tsx
      {client.services["voice-agent"] && (
        <section aria-labelledby="sched-h">
          <h3 id="sched-h" className="text-sm font-semibold text-text-primary mb-2">AI answering schedule</h3>
          <ScheduleEditor
            key={client.slug}
            viewer="owner"
            initial={readSchedule(client.schedule)}
            fallbackNumber={client.transferNumber || ""}
            businessPhone={client.contact.phone}
            saveUrl={`/api/clients/${encodeURIComponent(client.slug)}/schedule`}
          />
        </section>
      )}
```

- [ ] **Step 5: Portal wiring.** In `src/app/p/[token]/page.tsx`, after `config` is loaded:

```ts
  const voiceCfg = (config["voice-agent"] || {}) as Record<string, unknown>;
  const schedule = readSchedule(voiceCfg.schedule);
  const scheduleFallback = typeof voiceCfg.transferNumber === "string" ? voiceCfg.transferNumber : "";
  const businessPhone = typeof voiceCfg.businessPhone === "string" ? voiceCfg.businessPhone : "";
```

Import `readSchedule` from `@/lib/voice-schedule`, and pass `schedule={schedule} scheduleFallback={scheduleFallback} businessPhone={businessPhone}` to `PortalView`.

In `PortalView.tsx`:
- Add to `Props`: `schedule: VoiceSchedule | null; scheduleFallback: string; businessPhone: string`.
- Use a type import, and import `ScheduleEditor`.
- In the voice-agent card, directly after `<ForwardingHelp … />`, render:

```tsx
                      {key === "voice-agent" && (
                        <div className="mt-4 bg-bg-primary/50 border border-border rounded-lg p-4">
                          <ScheduleEditor
                            viewer="client"
                            initial={p.schedule}
                            fallbackNumber={p.scheduleFallback}
                            businessPhone={p.businessPhone}
                            saveUrl={`/api/portal/${p.token}/schedule`}
                          />
                        </div>
                      )}
```

- [ ] **Step 6: Typecheck and test.** `npx tsc --noEmit -p . && npm test` → clean and all pass.

- [ ] **Step 7: Screenshots, round 1.** With the dev server on 3100, use Playwright to capture the test client's portal voice card at 1280×900 and 390×844 for each preset (click each preset). Then read the PNGs.
  - Check: no horizontal scroll (`document.documentElement.scrollWidth` equals the viewport width), the day rows wrap cleanly on mobile, and the loop warning appears when the off-hours number is `(720) 555-0100` (the test client's business phone).
  - Fix anything off.
  - The dashboard needs an owner session, which isn't available locally. Confirm it compiles, and the owner reviews it after the push.

- [ ] **Step 8: Screenshots, round 2.** Re-capture after the fixes and confirm. Keyboard: Tab reaches each preset, the time inputs, the zone select and Save, and the focus ring is visible.

- [ ] **Step 9: Commit**

```bash
git add src/components/ScheduleEditor.tsx src/lib/dashboard-client.ts src/lib/dashboard-client.test.ts src/app/api/clients/route.ts src/app/dashboard/_components/clients/ClientWorkPanel.tsx "src/app/p/[token]/page.tsx" "src/app/p/[token]/PortalView.tsx"
git commit -m "Schedule editor in the dashboard and the client portal"
```

---

### Task 6: Live verification on the test number (needs the owner)

**Files:** may modify `src/lib/vapi.ts` (`inboundReply`, `phoneRoutingPatch`) and its tests, if Vapi wants different shapes.

- [ ] **Step 1: Final whole-branch review** (per the execution skill), then ask the owner for "push". Send screenshots of the portal editor with that request.

- [ ] **Step 2: After the push and deploy**, the owner sets a **Custom** schedule on Jontri Voice Test where the current time is **off**:
  - Today's AI hours end 1 hour ago.
  - The off-hours number is the owner's cell.

  Then the owner calls (708) 794-3482.
  Expected: the owner's cell rings.

  - **If Vapi rejects the PATCH** (the editor shows "Saved, but the phone line didn't update"): read the Vapi error from the runtime logs (`schedule routing failed`). Adjust `phoneRoutingPatch` (for example `server: { url, headers }` field names, or removing `server` with `{}` rather than `null`) with a failing test first. Push again with the owner's OK.
  - **If the call fails or the AI answers instead of transferring:** check the runtime logs for `vapi inbound`.
    - If the inbound route was hit but Vapi didn't accept `{ destination }`, switch `inboundReply`'s transfer branch to the fallback below. Write a failing test first.
    - Fallback: a transient assistant that greets and transfers immediately.

```ts
  return {
    assistant: {
      firstMessage: "One moment while I connect you.",
      model: { provider: "anthropic", model: "claude-sonnet-4-6", messages: [{ role: "system", content: "Immediately call the transferCall tool. Do not say anything else." }] },
      voice: { provider: "11labs", voiceId: "21m00Tcm4TlvDq8ikWAM" },
      tools: [{ type: "transferCall", destinations: [{ type: "number", number: offHoursNumber }] }],
    },
  };
```

- [ ] **Step 3: 24/7 check.** The owner switches to **AI answers 24/7** and calls again.
  Expected: the AI answers. That proves the assistant was re-attached.

- [ ] **Step 4: Forged request check.**

```bash
curl -s -w " [%{http_code}]\n" -X POST "https://jontri.com/api/vapi/inbound?c=jontri-voice-test&a=x" -H "Content-Type: application/json" -d '{"message":{"type":"assistant-request"}}'
```

Expected: `401`.

- [ ] **Step 5: Portal round-trip.** On the test client's portal, change the schedule to **When you're closed**.
  Expected: "Saved" appears, and the dashboard's Recent changes shows "Client: AI answers when the business is closed…".

- [ ] **Step 6:** Record the confirmed Vapi shapes as rulings in the ledger, and commit any shape fixes:

```bash
git commit -am "Vapi routing shapes confirmed live"
```
