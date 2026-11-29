# Weekly service audit (Build 2b of the hands-off delivery roadmap)

**Status:** approved in conversation on 2026-11-29: option B (health checks plus a weekly client summary), option A (healthy summaries send automatically, problems go to the owner), and Parts 1 and 2.

## Why

Once a client is live, Vince wants proof every week that everything still works, without checking by hand. Clients get a short weekly summary of what their AI did, so they keep seeing its value. Anything broken reaches Vince before the client notices, and a client never gets an "all good" email while something is broken.

## What changes for people

### Schedule
- Every **Monday at 14:00 UTC** (8am Mountain), a Vercel cron calls `/api/cron/weekly-audit`. It's the second cron in `vercel.json`.
- Only clients at the **`live`** stage are audited.

### Checks (per service the client has; approved or legacy services only)
| Service | Check | Fails when |
|---|---|---|
| chatbot | Ask a test question through the same code path `/api/chat` uses | No reply, or an error |
| chatbot | Fetch the client's website (config `websiteUrl`) with `safeFetchPage`, and look for `/api/chatbot?client=<slug>` in the HTML | The embed code isn't found. The check is skipped when there's no website URL. |
| voice-agent | Vapi: the assistant (`assistantId`) exists. If a `phoneNumberId` is stored, that number exists and is linked to this assistant, either through `assistantId` or through the scheduled server URL | The assistant or number is missing or not linked |
| voice-agent | Vapi calls from the last 7 days | At least 3 calls and 30% or more ended with an error `endedReason` (contains "error" or starts with `pipeline-` / `assistant-error`) |
| seo-audit | Re-run the free website audit (`auditHtml`) | Any score is 15 or more points lower than last week's stored score, or the site is unreachable |

- **Retries:** a failed website fetch or chatbot test is retried once after 30 seconds before it counts as a failure.
- **AI-search score:** not re-run weekly, because it costs an Anthropic call. The monthly report (Build 4) covers it.
- **Missing data:** a service with no assistant or no website yet is reported as "not set up", which is not a failure.

### Weekly client summary (sent only when every check passes)
- **Subject:** "Your AI crew this week: {business}".
- **Calls** (when there's a voice agent):
  - answered
  - handed to a person (`endedReason` is a forward or transfer)
  - average length in minutes
  - calls outside business hours, only when the client has a saved answering schedule
- **Chatbot** (when there's a chatbot): conversations, and leads captured.
- **Website scores** (when there's an SEO audit): each score, with its change since last week (▲ / ▼ / no change).
- **Empty sections are left out.** If nothing at all happened, the email says the AI was standing by and lists the health checks it passed.
- It ends with a booking link line.
- It's sent with `sendMail` to `contact_email`.

### When a check fails
- The client's summary is **held**, and the audit is saved with status `attention`.
- The Review tab shows an **alert card** above the drafts: "{business}: {failed check}", for example "Chatbot code is missing from acme.com". It has two buttons:
  - **Recheck:** re-runs that client's audit now. If it passes, the summary sends and the alert clears.
  - **Send summary anyway:** sends the held summary and clears the alert.
- The Review tab count includes alerts.

### Owner digest
- **When:** after all audits finish. The Monday job sends it about 10 minutes after starting (see the timing note below).
- **Content:** "Weekly audit: {n} healthy, {m} need attention", with each attention client named and what failed, plus a Review tab link.
- **Recipient:** `OWNER_EMAIL || ZOHO_EMAIL`.

## Technical design

### Data (migration `20261129_weekly_audit.sql`; the owner runs it)
**`weekly_audits` table:**
- `id uuid pk default gen_random_uuid()`
- `slug text not null`
- `week_start date not null` (the Monday, UTC)
- `checks jsonb not null default '[]'`: each item is `{service, name, ok, detail}`
- `summary jsonb not null default '{}'`: the numbers in the email, plus the SEO scores used for next week's comparison
- `status text not null check (status in ('healthy','attention'))`
- `sent_at timestamptz`
- `resolved_at timestamptz`
- `created_at timestamptz default now()`
- `updated_at timestamptz default now()`
- `unique (slug, week_start)`, so a re-run updates the same row

**`chat_events` table:**
- `id bigint generated always as identity pk`
- `slug text not null`
- `kind text not null check (kind in ('conversation','lead'))`
- `created_at timestamptz default now()`
- index on `(slug, created_at)`

**Both tables:** RLS on, no policies (service role only).

### Chat activity log
- `/api/chat` inserts a `conversation` event when the request has an empty `history`, which means it's the visitor's first message. It inserts a `lead` event when it emails a lead. The insert is fire-and-forget: it never blocks or fails the chat.
- **Review-tab and audit test chats** send a header `x-jontri-test: 1` and aren't counted.
  - It's a plain header, which is acceptable because it can only make a chat *not* count.

### Pure module `src/lib/weekly-audit.ts` (tested)
- `weekStart(nowMs): string`: the Monday of the current week (UTC), as a `YYYY-MM-DD` string.
- `voiceCallStats(calls, schedule?)`: returns `{ answered, handedOff, avgMinutes, afterHours?, errorRate, errored }`.
  - It's built from Vapi call objects (`startedAt`, `endedAt`, `endedReason`).
  - `afterHours` is counted only when a schedule is given, using the existing `voice-schedule` helpers. If those can't be used purely, `afterHours` is omitted. That's a ledgered ruling.
- `voiceCallsHealthy(stats)`: false when `errored >= 3 && errorRate >= 0.3`.
- `scoreDrops(prev, next)`: lists the scores that fell by 15 or more points.
- `embedPresent(html, slug)`.
- `auditStatus(checks)`: `"attention"` if any check has `ok === false`, otherwise `"healthy"`.
- `alertCards(audits, names)`: builds Review-tab alert cards from audits with status `attention` and no `resolved_at`.

### I/O module `src/lib/weekly-audit-run.ts`
- `auditClient(slug, origin, { send: boolean })`:
  1. Runs the checks, with retries.
  2. Builds the summary.
  3. Upserts the `weekly_audits` row.
  4. If the status is healthy and `send` is true, emails the client and sets `sent_at`.
  5. Returns the row.
- `sendHeldSummary(slug, weekStart)`.
- `ownerDigest(weekStart)`.
- **Vapi calls** use the existing `resolveVapiKey(cfg)`:
  - `GET /assistant/{id}`
  - `GET /phone-number/{id}`
  - `GET /call?assistantId=…&createdAtGt=…&limit=100`

  Each has a 20-second timeout.

### Fan-out
- **`GET /api/cron/weekly-audit`** (Bearer `CRON_SECRET`):
  - Lists live clients.
  - For each one, fires `fetch(`${origin}/api/cron/weekly-audit/${slug}`, { headers: Bearer })` without waiting on the full result. It uses `after()` and `Promise.allSettled`, with a 5-second connect timeout per request.
  - Then, in `after()`, it waits about 4 minutes and sends the owner digest from the stored rows. Clients still running at that point are listed as "still checking".
  - `maxDuration = 300`.
- **`GET /api/cron/weekly-audit/[slug]`** (Bearer `CRON_SECRET`): `auditClient(slug, origin, { send: true })`, with `maxDuration = 300`.
- **Admin actions:** `POST /api/review/alerts/[slug]` with `{ action: "recheck" | "send" }`.
  - **recheck:** runs `auditClient(…, { send: true })`. If the result is healthy, it also sets `resolved_at`.
  - **send:** runs `sendHeldSummary`, then sets `resolved_at`.
  - It's protected by the existing `/api/review/:path*` matcher.
- **`GET /api/review`** also returns `alerts`, built from `alertCards`.

### Emails (`lifecycle-emails.ts`, tested, all inputs escaped)
- `clientWeeklySummaryEmail({ contactName, business, calls?, chat?, scores?, checksPassed, bookingUrl, portalUrl })`
- `ownerWeeklyDigestEmail({ weekStart, healthy, attention: {business, problems}[], pending, reviewUrl })`

### Dashboard
- `ReviewPanel` renders alert cards first.
  - Each card shows the business name, the failed checks with their detail, and the date.
  - It has **Recheck** and **Send summary anyway** buttons.
- The header count is drafts plus alerts.

## Error handling
- **A per-client audit crashing** is caught. The row is saved as `attention`, with a check named "Audit couldn't run" and its error.
- **Vapi or the website timing out** counts as a failed check, after the retry.
- **The client email failing** leaves `sent_at` empty. The row stays `healthy`, and the owner digest notes "summary email failed".
- **A re-run in the same week** updates the same row. It never sends a second summary when `sent_at` is already set, unless it's sent through "Send summary anyway".

## Security
- Both cron routes require `CRON_SECRET` (timing-safe compare, same as the lead-reminder cron). The alert route is admin JWT.
- Website fetches use `safeFetchPage` (SSRF guard).
- The test-chat header can only stop a chat being counted.
- No client data goes to any other client. The summary is built from that client's own rows and their own Vapi assistant.

## Testing
- **Unit tests for `weekly-audit.ts`:**
  - week start across a Sunday/Monday boundary
  - call stats (handed off, average length, empty list)
  - the voice error threshold
  - score drops (exactly 15 counts as a drop, 14 doesn't)
  - embed detection (other slugs and partial matches don't count)
  - audit status
  - alert cards (resolved alerts are excluded)
- **Email tests:** sections are omitted when empty, "standing by" when everything is empty, escaping, and the digest counts.
- **Local manual test** on the test client, with its stage temporarily set to `live` and restored afterwards:
  - run the per-client route with the secret
  - check the row, and that the summary email is built (it can't send locally)
  - force a failure by checking against a wrong slug for embed presence, using a test-only override of the website URL that's removed afterwards
  - see the alert card, then Recheck and Send anyway
- Then `npm test`, lint and `next build` with the dev server stopped, plus two screenshot rounds of the alert card.

## Not in this build
- AI-search re-scoring (monthly report).
- Client-facing weekly summaries in the portal (email only for now).
- Auto-fixing problems: Vince decides.
- Monitoring manual services (prospector, reviews and so on), which come with their builds.
