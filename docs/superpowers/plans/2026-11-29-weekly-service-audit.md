# Weekly Service Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Monday, each live client's services are health-checked. Healthy clients automatically get a weekly summary email. Any failure holds that client's summary and shows an alert card in the owner's Review tab, with Recheck and Send anyway. The owner also gets a digest.

**Architecture:**
- **Pure rules** live in `src/lib/weekly-audit.ts` (tested): week start, call stats, thresholds, embed detection, status, alert cards, number linking.
- **I/O** lives in `src/lib/weekly-audit-run.ts`: checks with one retry, summary, upsert, sending, and the digest.
- **A cron route fans out** one request per client to `/api/cron/weekly-audit/[slug]`, then sends the digest from `after()`.
- **Chat activity** is logged to `chat_events` from `/api/chat`.
- **The Review tab** gains alert cards.

**Tech Stack:** Next.js 16 (`after()`), Supabase service role, Vapi REST, `safeFetchPage` + `auditHtml`, nodemailer through `sendMail`, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-29-weekly-service-audit-design.md`

## Global Constraints

- **Schedule:** cron `0 14 * * 1` for `/api/cron/weekly-audit`. Only `stage = 'live'` clients are audited, and only their review services that are visible (approved or legacy).
- **Thresholds:**
  - voice fails when `errored >= 3 && errored/total >= 0.3`
  - an SEO score fails when it drops by `>= 15` points from last week's stored score
  - one retry, 30 seconds later, for website fetches and the chatbot test
- **An errored call** has an `endedReason` that includes `"error"` or starts with `"pipeline-"`. **A handed-off call** has an `endedReason` that includes `"forward"` or `"transfer"`.
- **AI search is not re-run weekly.**
- **Rows:** `weekly_audits` is unique on `(slug, week_start)`. A re-run updates the row, and `sent_at` set means never auto-send again.
- **The chat test header** is `x-jontri-test: 1`. Chats carrying it aren't logged.
- **Security:** cron routes check Bearer `CRON_SECRET` with a timing-safe compare (copy `authorized()` from `src/app/api/cron/lead-reminder/route.ts`). Alert actions sit under `/api/review/` (already admin-protected).
- **Repo rules:**
  - Pure tested modules import only `node:*` or types. Tests import with `.ts`. Never use runtime `.ts` imports between app modules (TS5097).
  - No `transition-all`, no default blue or indigo. Invoke `ui-ux-pro-max` before UI (Task 5). Do two screenshot rounds.
  - Port 3100. No `next build` while dev is running.
  - Stage files by path. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push only on "push". The owner runs migrations. `$SCRATCH` is the scratchpad.

## Review Focus

1. **A client gets an "all good" summary while something is broken** (a check errored or threw). Expected: `auditStatus` is `"attention"`, nothing is sent, and an alert card appears. Pinned by the `auditStatus` tests, plus the crash path in `auditClient` (Task 4) recording an "Audit couldn't run" failed check.
2. **A double send in the same week** (cron retry, Recheck after a send). Expected: one email only. Pinned by `shouldSendSummary` tests (Task 1).
3. **Embed detection false positives** (another client's slug, or a slug that's a prefix of the real one). Pinned by the `embedPresent` tests.
4. **Owner test chats inflating client numbers.** Pinned by the `/api/chat` header check (Task 3) and `ChatTester` sending the header.
5. **A legacy client with no stored scores or no assistant.** Expected: "not set up" checks count as passing, not failures. Pinned by `auditStatus` with `ok: null`.

---

### Task 1: Pure audit rules (`src/lib/weekly-audit.ts`)

**Files:** create `src/lib/weekly-audit.ts`, `src/lib/weekly-audit.test.ts`

**Interfaces (produces):**
- `type Check = { service: string; name: string; ok: boolean | null; detail: string }` (`null` means not set up or skipped)
- `weekStart(nowMs: number): string`
- `type VapiCall = { startedAt?: string; endedAt?: string; endedReason?: string }`
- `voiceCallStats(calls: VapiCall[], isAfterHours?: (ms: number) => boolean): { total: number; answered: number; handedOff: number; avgMinutes: number; afterHours?: number; errored: number }`
- `voiceCallsHealthy(s: { total: number; errored: number }): boolean`
- `scoreDrops(prev: Record<string, number> | undefined, next: Record<string, number>): string[]`
- `embedPresent(html: string, slug: string): boolean`
- `numberLinked(phone: { assistantId?: string | null; server?: { url?: string } | null }, assistantId: string): boolean`
- `auditStatus(checks: Check[]): "healthy" | "attention"`
- `shouldSendSummary(row: { status: string; sent_at: string | null } | null): boolean`
- `type AlertCard = { slug: string; business: string; weekStart: string; problems: string[] }`
- `alertCards(rows: { slug: string; week_start: string; status: string; resolved_at: string | null; checks: Check[] }[], names: Record<string, string>): AlertCard[]`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/weekly-audit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { weekStart, voiceCallStats, voiceCallsHealthy, scoreDrops, embedPresent, numberLinked, auditStatus, shouldSendSummary, alertCards } from "./weekly-audit.ts";

test("week start is the Monday (UTC) of the current week", () => {
  assert.equal(weekStart(Date.parse("2026-11-30T14:00:00Z")), "2026-11-30"); // Monday
  assert.equal(weekStart(Date.parse("2026-12-06T23:59:00Z")), "2026-11-30"); // Sunday
  assert.equal(weekStart(Date.parse("2026-12-07T00:00:00Z")), "2026-12-07");
});

const call = (mins: number, endedReason = "customer-ended-call", startedAt = "2026-11-25T15:00:00Z") => ({
  startedAt,
  endedAt: new Date(Date.parse(startedAt) + mins * 60_000).toISOString(),
  endedReason,
});

test("call stats: answered, handed off, average minutes, errors", () => {
  const s = voiceCallStats([call(2), call(4, "assistant-forwarded-call"), call(0, "pipeline-error-openai-llm-failed"), call(3, "call.in-progress.error-vapifault")]);
  assert.equal(s.total, 4);
  assert.equal(s.errored, 2);
  assert.equal(s.answered, 2);
  assert.equal(s.handedOff, 1);
  assert.equal(s.avgMinutes, 3);
  assert.equal(s.afterHours, undefined);
});

test("call stats: empty week and after-hours counting", () => {
  assert.deepEqual(voiceCallStats([]), { total: 0, answered: 0, handedOff: 0, avgMinutes: 0, errored: 0 });
  const s = voiceCallStats([call(1, undefined, "2026-11-25T03:00:00Z"), call(1)], (ms) => new Date(ms).getUTCHours() < 6);
  assert.equal(s.afterHours, 1);
});

test("voice unhealthy only at 3+ errors making up 30%+", () => {
  assert.equal(voiceCallsHealthy({ total: 10, errored: 3 }), true);
  assert.equal(voiceCallsHealthy({ total: 9, errored: 3 }), false);
  assert.equal(voiceCallsHealthy({ total: 2, errored: 2 }), true);
  assert.equal(voiceCallsHealthy({ total: 0, errored: 0 }), true);
});

test("score drops of 15+ points; no previous scores means no drops", () => {
  assert.deepEqual(scoreDrops({ seo: 80, trust: 70, speed: 90 }, { seo: 65, trust: 56, speed: 95 }), ["seo"]);
  assert.deepEqual(scoreDrops(undefined, { seo: 10 }), []);
});

test("embed detection matches this client's exact slug only", () => {
  const tag = (s: string) => `<script src="https://jontri.com/api/chatbot?client=${s}&color=%2335e0c2"></script>`;
  assert.equal(embedPresent(tag("acme"), "acme"), true);
  assert.equal(embedPresent(`<script src="/api/chatbot?client=acme"></script>`, "acme"), true);
  assert.equal(embedPresent(tag("acme-hvac"), "acme"), false);
  assert.equal(embedPresent(tag("bolt"), "acme"), false);
  assert.equal(embedPresent("<html></html>", "acme"), false);
});

test("phone number linked directly or through the scheduled server URL", () => {
  assert.equal(numberLinked({ assistantId: "a1" }, "a1"), true);
  assert.equal(numberLinked({ assistantId: null, server: { url: "https://jontri.com/api/vapi/inbound?assistant=a1&s=x" } }, "a1"), true);
  assert.equal(numberLinked({ assistantId: "other" }, "a1"), false);
  assert.equal(numberLinked({}, "a1"), false);
});

test("status: any failed check needs attention; skipped checks don't", () => {
  assert.equal(auditStatus([{ service: "chatbot", name: "x", ok: true, detail: "" }, { service: "seo-audit", name: "y", ok: null, detail: "not set up" }]), "healthy");
  assert.equal(auditStatus([{ service: "chatbot", name: "x", ok: false, detail: "gone" }]), "attention");
  assert.equal(auditStatus([]), "healthy");
});

test("summary sends once per week, only when healthy", () => {
  assert.equal(shouldSendSummary({ status: "healthy", sent_at: null }), true);
  assert.equal(shouldSendSummary({ status: "healthy", sent_at: "2026-11-30T14:05:00Z" }), false);
  assert.equal(shouldSendSummary({ status: "attention", sent_at: null }), false);
  assert.equal(shouldSendSummary(null), false);
});

test("alert cards: unresolved attention rows with failed checks only", () => {
  const cards = alertCards(
    [
      { slug: "a", week_start: "2026-11-30", status: "attention", resolved_at: null, checks: [{ service: "chatbot", name: "Chatbot code on website", ok: false, detail: "Not found on acme.com" }, { service: "seo-audit", name: "SEO", ok: true, detail: "" }] },
      { slug: "b", week_start: "2026-11-30", status: "attention", resolved_at: "2026-11-30T15:00:00Z", checks: [] },
      { slug: "c", week_start: "2026-11-30", status: "healthy", resolved_at: null, checks: [] },
    ],
    { a: "Acme" },
  );
  assert.deepEqual(cards, [{ slug: "a", business: "Acme", weekStart: "2026-11-30", problems: ["Chatbot code on website: Not found on acme.com"] }]);
});
```

- [ ] **Step 2: Run** `node --test src/lib/weekly-audit.test.ts`. Expected: FAIL with module not found.

- [ ] **Step 3: Implement**

```ts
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
  return Object.keys(next).filter((k) => typeof prev[k] === "number" && prev[k] - next[k] >= 15);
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
  return rows
    .filter((r) => r.status === "attention" && !r.resolved_at)
    .map((r) => ({
      slug: r.slug,
      business: names[r.slug] || r.slug,
      weekStart: r.week_start,
      problems: (r.checks || []).filter((c) => c.ok === false).map((c) => `${c.name}: ${c.detail}`),
    }));
}
```

- [ ] **Step 4: Run** `node --test src/lib/weekly-audit.test.ts`. Expected: PASS (10 tests).

- [ ] **Step 5: Commit** `src/lib/weekly-audit.ts` and `src/lib/weekly-audit.test.ts` with the message "Weekly audit rules: week start, call stats, thresholds, embed check, alerts".

---

### Task 2: Weekly emails

**Files:** modify `src/lib/lifecycle-emails.ts` and `src/lib/lifecycle-emails.test.ts`

**Interfaces (produces):**
- `clientWeeklySummaryEmail(p: { contactName: string; business: string; calls?: { answered: number; handedOff: number; avgMinutes: number; afterHours?: number }; chat?: { conversations: number; leads: number }; scores?: { now: Record<string, number>; prev?: Record<string, number> }; checksPassed: string[]; bookingUrl: string; portalUrl: string })`
- `ownerWeeklyDigestEmail(p: { weekStart: string; healthy: number; attention: { business: string; problems: string[] }[]; pending: string[]; failedSends: string[]; reviewUrl: string })`

- [ ] **Step 1: Write the failing tests.** Add both names to the test file's import list, then append:

```ts
test("weekly summary: sections only when there is data; score changes marked", () => {
  const e = clientWeeklySummaryEmail({
    contactName: "Dana", business: "Acme <x>",
    calls: { answered: 14, handedOff: 2, avgMinutes: 2.5, afterHours: 5 },
    scores: { now: { seo: 82, trust: 60 }, prev: { seo: 80, trust: 60 } },
    checksPassed: ["AI receptionist is online"], bookingUrl: "https://cal.com/x", portalUrl: "https://jontri.com/p/t",
  });
  assert.match(e.subject, /Your AI crew this week: Acme <x>/);
  assert.match(e.html, /14<\/strong> calls answered/);
  assert.match(e.html, /5<\/strong> outside business hours/);
  assert.match(e.html, /▲ 2/);
  assert.doesNotMatch(e.html, /Chatbot/);
  assert.match(e.html, /Acme &lt;x&gt;/);
});

test("weekly summary: quiet week says it's standing by and lists passed checks", () => {
  const e = clientWeeklySummaryEmail({ contactName: "Dana", business: "Acme", checksPassed: ["Chatbot answered a test question"], bookingUrl: "b", portalUrl: "p" });
  assert.match(e.html, /standing by/i);
  assert.match(e.html, /Chatbot answered a test question/);
});

test("owner digest: counts, problems, still-checking and failed sends", () => {
  const e = ownerWeeklyDigestEmail({ weekStart: "2026-11-30", healthy: 6, attention: [{ business: "Acme", problems: ["Chatbot code on website: missing"] }], pending: ["Bolt"], failedSends: ["Cedar"], reviewUrl: "https://jontri.com/dashboard?view=review" });
  assert.match(e.subject, /6 healthy, 1 needs? attention/);
  assert.match(e.html, /Chatbot code on website: missing/);
  assert.match(e.html, /Bolt/);
  assert.match(e.html, /Cedar/);
});
```

- [ ] **Step 2: Run** `node --test src/lib/lifecycle-emails.test.ts`. Expected: FAIL (not exported).

- [ ] **Step 3: Implement.** Add these after `ownerPhoneChoiceEmail` in `lifecycle-emails.ts`:

```ts
const SCORE_NAMES: Record<string, string> = { seo: "Google SEO", ai: "AI search", speed: "Speed & mobile", trust: "Trust signals" };

export function clientWeeklySummaryEmail(p: {
  contactName: string; business: string;
  calls?: { answered: number; handedOff: number; avgMinutes: number; afterHours?: number };
  chat?: { conversations: number; leads: number };
  scores?: { now: Record<string, number>; prev?: Record<string, number> };
  checksPassed: string[]; bookingUrl: string; portalUrl: string;
}) {
  const parts: string[] = [];
  if (p.calls && p.calls.answered > 0) {
    const extra = [
      typeof p.calls.afterHours === "number" ? `<strong>${p.calls.afterHours}</strong> outside business hours` : "",
      p.calls.handedOff ? `<strong>${p.calls.handedOff}</strong> handed to your team` : "",
      `about ${p.calls.avgMinutes} min each`,
    ].filter(Boolean).join(" · ");
    parts.push(`<p><strong>Calls:</strong> <strong>${p.calls.answered}</strong> calls answered (${extra}).</p>`);
  }
  if (p.chat && (p.chat.conversations > 0 || p.chat.leads > 0)) {
    parts.push(`<p><strong>Chatbot:</strong> <strong>${p.chat.conversations}</strong> conversations, <strong>${p.chat.leads}</strong> new leads captured.</p>`);
  }
  if (p.scores && Object.keys(p.scores.now).length) {
    const rows = Object.entries(p.scores.now).map(([k, v]) => {
      const before = p.scores?.prev?.[k];
      const diff = typeof before === "number" ? v - before : 0;
      const mark = diff > 0 ? ` ▲ ${diff}` : diff < 0 ? ` ▼ ${-diff}` : "";
      return `<li>${esc(SCORE_NAMES[k] || k)}: <strong>${v}</strong>/100${mark}</li>`;
    });
    parts.push(`<p><strong>Website scores:</strong></p><ul>${rows.join("")}</ul>`);
  }
  const body = parts.length
    ? parts.join("\n")
    : "<p>A quiet week. Your AI crew is standing by and ready for the next customer.</p>";
  const checks = p.checksPassed.length ? `<p style="color:#7a756d;font-size:13px">Weekly health check passed: ${p.checksPassed.map(esc).join(" · ")}.</p>` : "";
  return {
    subject: subj(`Your AI crew this week: ${p.business}`),
    html: shell(
      `This week at ${esc(p.business)}`,
      `<p>Hi ${esc(p.contactName || "there")},</p>\n${body}\n${checks}\n<p>Want to get more out of it? <a href="${esc(p.bookingUrl)}">Book a quick call</a>.</p>\n${button(p.portalUrl, "Open your portal")}`,
    ),
  };
}

export function ownerWeeklyDigestEmail(p: { weekStart: string; healthy: number; attention: { business: string; problems: string[] }[]; pending: string[]; failedSends: string[]; reviewUrl: string }) {
  const n = p.attention.length;
  const list = n
    ? `<ul>${p.attention.map((a) => `<li><strong>${esc(a.business)}</strong>: ${a.problems.map(esc).join("; ")}</li>`).join("")}</ul>`
    : "<p>Everything checked out.</p>";
  const pending = p.pending.length ? `<p>Still checking: ${p.pending.map(esc).join(", ")}.</p>` : "";
  const failed = p.failedSends.length ? `<p>Summary email failed for: ${p.failedSends.map(esc).join(", ")}.</p>` : "";
  return {
    subject: subj(`Weekly audit: ${p.healthy} healthy, ${n} need${n === 1 ? "s" : ""} attention`),
    html: shell(`Weekly audit (week of ${esc(p.weekStart)})`, `${list}\n${pending}\n${failed}\n${button(p.reviewUrl, "Open the Review tab")}`),
  };
}
```

- [ ] **Step 4: Run** `node --test src/lib/lifecycle-emails.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** both files with the message "Weekly summary and owner digest emails".

---

### Task 3: Migration and chat activity log

**Files:**
- Create: `supabase/migrations/20261129_weekly_audit.sql`
- Modify: `src/app/api/chat/route.ts`, `src/app/dashboard/_components/review/ChatTester.tsx`

- [ ] **Step 1: Migration** (also copy it to `C:\Users\vince\OneDrive\Desktop\Jontri weekly audit SQL.sql`):

```sql
-- Weekly service audit (Build 2b). Run once in the Supabase SQL Editor.
create table if not exists public.weekly_audits (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  week_start date not null,
  checks jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  status text not null check (status in ('healthy', 'attention')),
  sent_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (slug, week_start)
);
alter table public.weekly_audits enable row level security;

create table if not exists public.chat_events (
  id bigint generated always as identity primary key,
  slug text not null,
  kind text not null check (kind in ('conversation', 'lead')),
  created_at timestamptz not null default now()
);
create index if not exists chat_events_slug_created_idx on public.chat_events (slug, created_at);
alter table public.chat_events enable row level security;
```

- [ ] **Step 2: Log chat events.**
  - In `/api/chat/route.ts`, add `import { getSupabaseAdmin } from "@/lib/supabase";` if it isn't already imported (the file already reads clients, so check).
  - After `const { client, config } = data;`, add:

```ts
  // Activity for the weekly summary. Never blocks or fails the chat; owner test chats aren't counted.
  const countable = request.headers.get("x-jontri-test") !== "1";
  const logChat = (kind: "conversation" | "lead") => {
    if (!countable) return;
    void Promise.resolve(getSupabaseAdmin().from("chat_events").insert({ slug, kind })).then(
      ({ error }) => error && console.error("chat_events:", error.message),
      () => {},
    );
  };
  if (!Array.isArray(history) || history.length === 0) logChat("conversation");
```

  - Inside the `if (contact && leadTo) {` block, add `logChat("lead");` as its first line.

- [ ] **Step 3: Exclude test chats.** In `ChatTester.tsx`, change the fetch headers to `{ "Content-Type": "application/json", "x-jontri-test": "1" }`. If `/api/chat`'s CORS preflight lists allowed headers, add `x-jontri-test` there. Check with `grep -n "Allow-Headers" src/app/api/chat/route.ts`; same-origin calls don't need it.

- [ ] **Step 4: Verify.** Run `npx tsc --noEmit -p . && npx eslint src/app/api/chat src/app/dashboard/_components/review && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`. Expected: clean and passing.

- [ ] **Step 5: Commit** the migration, the chat route and `ChatTester` with the message "Weekly audit tables; log chat conversations and leads (test chats excluded)".

---

### Task 4: Audit runner, cron routes, schedule

**Files:**
- Create: `src/lib/weekly-audit-run.ts`, `src/app/api/cron/weekly-audit/route.ts`, `src/app/api/cron/weekly-audit/[slug]/route.ts`, `src/lib/cron-auth.ts`
- Modify: `vercel.json`, `src/app/api/cron/lead-reminder/route.ts` (use the shared `cron-auth`)

**Interfaces (produces):**
- `cronAuthorized(request: Request, secret: string): boolean`
- `auditClient(slug: string, origin: string, opts: { send: boolean }): Promise<{ status: "healthy" | "attention"; sent: boolean } | null>`
- `sendHeldSummary(slug: string, weekStart: string, origin: string): Promise<boolean>`
- `sendOwnerDigest(weekStart: string, origin: string, pendingSlugs: string[]): Promise<void>`

- [ ] **Step 1: `src/lib/cron-auth.ts`.** Move `authorized()` here from the lead-reminder route and export it as `cronAuthorized`. Make the lead-reminder route import it.

```ts
import { timingSafeEqual } from "node:crypto";

/** Vercel Cron sends "Authorization: Bearer $CRON_SECRET". */
export function cronAuthorized(request: Request, secret: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") || "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}
```

- [ ] **Step 2: `src/lib/weekly-audit-run.ts`**

```ts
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
  weekStart, voiceCallStats, voiceCallsHealthy, scoreDrops, embedPresent, numberLinked, auditStatus, shouldSendSummary, alertCards, type Check, type VapiCall,
} from "@/lib/weekly-audit";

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

      const site = normalizeUserUrl(str(config.chatbot?.websiteUrl));
      if (!site) checks.push({ service: "chatbot", name: "Chatbot code on website", ok: null, detail: "No website on file" });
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
        const healthy = voiceCallsHealthy(stats);
        checks.push({ service: "voice-agent", name: "Calls completing", ok: healthy, detail: healthy ? `${stats.answered} calls this week` : `${stats.errored} of ${stats.total} calls ended in errors` });
        summary.calls = stats;
      }
    }

    if (has("seo-audit")) {
      const site = normalizeUserUrl(str(config["seo-audit"]?.websiteUrl));
      if (!site) checks.push({ service: "seo-audit", name: "Website scores", ok: null, detail: "No website on file" });
      else {
        const page = await withRetry(() => safeFetchPage(site), () => true).catch(() => null);
        if (!page) checks.push({ service: "seo-audit", name: "Website reachable", ok: false, detail: `Couldn't load ${site.hostname}` });
        else {
          const final = new URL(page.finalUrl);
          const audit = auditHtml({ html: page.html, finalUrl: page.finalUrl, responseMs: page.responseMs, hasLlmsTxt: await publicFileExists(final, "/llms.txt") });
          const drops = scoreDrops(prevScores, audit.scores);
          checks.push({ service: "seo-audit", name: "Website scores", ok: drops.length === 0, detail: drops.length ? `Dropped 15+ points: ${drops.join(", ")}` : "No big drops" });
          summary.scores = audit.scores;
          summary.prevScores = prevScores || null;
        }
      }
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
  if (ok) await sb.from("weekly_audits").update({ sent_at: new Date().toISOString() }).eq("slug", slug).eq("week_start", week);
  return ok;
}

export async function sendHeldSummary(slug: string, week: string, origin: string): Promise<boolean> {
  const ok = await sendSummary(slug, week, origin);
  await getSupabaseAdmin().from("weekly_audits").update({ resolved_at: new Date().toISOString() }).eq("slug", slug).eq("week_start", week);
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
```

  Check the `voice-schedule` names before relying on them: `readSchedule(stored)` returns `VoiceSchedule | null`, and `aiShouldAnswer(s, nowMs)` uses `mode` / `timezone` / `businessHours` / `aiHours`. With `mode: "closed"`, it returns true outside business hours. Confirm by reading lines 140-160 of `voice-schedule.ts`. If the semantics differ, adapt the predicate and ledger the ruling.

- [ ] **Step 3: Cron routes.**

`src/app/api/cron/weekly-audit/[slug]/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { auditClient } from "@/lib/weekly-audit-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One client's weekly audit (called by the Monday fan-out).
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await auditClient(slug, origin, { send: true });
  return r ? NextResponse.json(r) : NextResponse.json({ error: "Client not found" }, { status: 404 });
}
```

`src/app/api/cron/weekly-audit/route.ts`:

```ts
import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { cronAuthorized } from "@/lib/cron-auth";
import { sendOwnerDigest } from "@/lib/weekly-audit-run";
import { weekStart } from "@/lib/weekly-audit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Monday: start one audit per live client (each in its own function), then email Vince the digest.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("stage", "live");
  const slugs = (data || []).map((c) => c.slug as string);
  const week = weekStart(Date.now());
  after(async () => {
    await Promise.allSettled(
      slugs.map((slug) =>
        fetch(`${origin}/api/cron/weekly-audit/${encodeURIComponent(slug)}`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(240_000) }).catch(() => null),
      ),
    );
    await sendOwnerDigest(week, origin, slugs);
  });
  return NextResponse.json({ started: slugs.length, week });
}
```

  Ruling noted in advance: the fan-out waits for each per-client request (up to 240 seconds) instead of sleeping about 4 minutes. That way the digest goes out as soon as everything finishes, and anything still running at 240 seconds is listed as "still checking". It's the same outcome as the spec with less idle waiting.

- [ ] **Step 4: Schedule.** Set `vercel.json` to:

```json
{
  "crons": [
    { "path": "/api/cron/lead-reminder", "schedule": "0 14 * * *" },
    { "path": "/api/cron/weekly-audit", "schedule": "0 14 * * 1" }
  ]
}
```

- [ ] **Step 5: Verify.** Run `npx tsc --noEmit -p . && npx eslint src/lib src/app/api/cron && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`. Expected: clean and passing.

- [ ] **Step 6: Commit** the new files, the lead-reminder route and `vercel.json` with the message "Weekly audit runner, Monday fan-out cron, owner digest".

---

### Task 5: Review tab alerts

**Files:**
- Create: `src/app/api/review/alerts/[slug]/route.ts`
- Modify: `src/app/api/review/route.ts` (return `alerts`), `src/app/dashboard/_components/review/ReviewPanel.tsx` (alert cards, count), `src/app/dashboard/page.tsx` (count includes alerts)

- [ ] **Step 1: Invoke `ui-ux-pro-max`.** Follow the existing ReviewPanel card style.

- [ ] **Step 2: `GET /api/review` returns alerts.**
  - Import `alertCards` and `type Check` from `@/lib/weekly-audit`.
  - Before the early `if (!cards.length) return …`, load `const { data: auditRows } = await sb.from("weekly_audits").select("slug, week_start, status, resolved_at, checks").eq("status", "attention").is("resolved_at", null);`
  - Build `const names = Object.fromEntries((clients || []).map((c) => [c.slug, c.name]));` and `const alerts = alertCards((auditRows || []) as Parameters<typeof alertCards>[0], names);`.
  - Return `{ cards, alerts }` in both return paths (the early return becomes `{ cards: [], alerts }`).

- [ ] **Step 3: The alert action route.**

```ts
// src/app/api/review/alerts/[slug]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { auditClient, sendHeldSummary } from "@/lib/weekly-audit-run";
import { weekStart } from "@/lib/weekly-audit";

export const maxDuration = 300;

// POST /api/review/alerts/<slug> — recheck a client's weekly audit, or send the held summary anyway (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const week = typeof body?.weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.weekStart) ? body.weekStart : weekStart(Date.now());
  if (body?.action === "recheck") {
    const r = await auditClient(slug, origin, { send: true });
    return r ? NextResponse.json(r) : NextResponse.json({ error: "Client not found" }, { status: 404 });
  }
  if (body?.action === "send") {
    const sent = await sendHeldSummary(slug, week, origin);
    return NextResponse.json({ sent });
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
```

- [ ] **Step 4: ReviewPanel alert cards.**
  - Add the state `const [alerts, setAlerts] = useState<AlertCard[]>([])`, with `import type { AlertCard } from "@/lib/weekly-audit"`.
  - In `load`, `setAlerts(d.alerts || [])`, and call `onCountChange` with `reviewCount + (d.alerts || []).length`.
  - The empty state shows only when both lists are empty.
  - Render alerts before cards using this component:

```tsx
function AlertCardView({ alert: a, onDone }: { alert: AlertCard; onDone: () => void }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  async function act(action: "recheck" | "send") {
    setBusy(action);
    setMsg("");
    try {
      const r = await fetch(`/api/review/alerts/${encodeURIComponent(a.slug)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, weekStart: a.weekStart }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg(d.error || "Something went wrong.");
      else if (action === "recheck" && d.status === "attention") setMsg("Still failing. Check the details above.");
      else if (action === "send" && d.sent === false) setMsg("Couldn't send the summary email.");
      onDone();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy("");
    }
  }
  return (
    <article className="bg-bg-card border border-red-500/30 rounded-xl p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-text-primary">Weekly audit · {a.business}</h3>
          <p className="text-xs text-text-muted">Week of {a.weekStart} · summary held until this is fixed</p>
        </div>
        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-500/15 text-red-400">Needs attention</span>
      </header>
      <ul className="mt-3 list-disc pl-5 space-y-1 text-sm text-text-secondary">
        {a.problems.map((p, i) => <li key={i}>{p}</li>)}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(busy)} onClick={() => act("recheck")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>{busy === "recheck" ? "Checking… (up to a minute)" : "Recheck"}</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => act("send")} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>{busy === "send" ? "Sending…" : "Send summary anyway"}</button>
      </div>
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </article>
  );
}
```

  - In `page.tsx`'s initial count fetch, add `(d.alerts || []).length` to the count.

- [ ] **Step 5: Verify.** Run `npx tsc --noEmit -p . && npx eslint src/app/api/review src/app/dashboard && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`.

- [ ] **Step 6: Commit** the alert route, the review route, ReviewPanel and page with the message "Review tab: weekly audit alerts with Recheck and Send anyway".

---

### Task 6: End-to-end check and build

- [ ] **Step 1:** Confirm the owner has run the migration: `select to_regclass('public.weekly_audits'), to_regclass('public.chat_events');` must return both names. If it doesn't, stop and ask the owner to run it. The local test needs the tables.
- [ ] **Step 2:** Add `CRON_SECRET=local-test-secret` to `.env.local` temporarily (strip any BOM afterwards; see the earlier ruling) and start dev on 3100.
  - Save the test client's `stage`.
  - Set `jontri-voice-test`'s stage to `live`.
  - Run `curl /api/cron/weekly-audit/jontri-voice-test` with the Bearer secret.
  - Expected: JSON with `status`. The chatbot answers. The embed isn't found on jontri.com, because the jontri.com homepage doesn't contain the client's embed, so expect `attention` with "Chatbot code on website: Not found on jontri.com". The voice checks pass.
  - Look at the row via SQL.
- [ ] **Step 3:**
  - The Review tab shows the alert card. Take screenshot round 1.
  - Click "Send summary anyway". Expected: `{sent:false}` locally (no Zoho), and the alert clears because `resolved_at` is set.
  - Run `curl` of the fan-out `/api/cron/weekly-audit` with the secret. Expected: `{"started":1,…}`.
  - Take screenshot round 2 of the empty state.
- [ ] **Step 4: Clean up.**
  - Restore the stage.
  - Delete the test `weekly_audits` row(s) for `jontri-voice-test` and any `chat_events` rows created during the test.
  - Remove `CRON_SECRET` from `.env.local` (and strip any BOM).
  - Stop the dev server.
- [ ] **Step 5:** Run `npm test`, `npx eslint src` and `npx next build`. Expected: all pass, and the build lists `/api/cron/weekly-audit`, `/api/cron/weekly-audit/[slug]` and `/api/review/alerts/[slug]`.
- [ ] **Step 6: Handoff:**
  - After "push", the first audit runs next Monday at 8am Mountain.
  - It needs `CRON_SECRET` in Vercel, which is the same one the morning reminder needs.
