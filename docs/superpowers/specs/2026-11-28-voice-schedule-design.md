# AI Voice Agent Answering Schedule — Design

**Date:** 2026-11-28
**Status:** Draft for owner review

## Goal

Let each voice client choose **when the AI receptionist answers**. Outside those hours, calls to the AI number ring a real person instead.

## Decisions made with the owner

| Question | Decision |
|---|---|
| What happens to a call outside AI hours | It is passed to a real person's phone (the "off-hours number") |
| Who can edit the schedule | The client (in their portal) and the owner (in the dashboard); every change is logged |
| Shape of the schedule | Presets plus custom hours: "AI answers 24/7", "AI answers when we're closed", "Custom" |
| How it is enforced | Approach A: jontri.com decides on every inbound call (Vapi `assistant-request`) |
| Holiday / one-off dates | Out of scope for now |

## How a call flows

1. A caller dials the client's AI number (directly, or because the client forwards their business line to it).
2. **If the client's mode is "AI answers 24/7":** the number stays attached directly to the assistant, as it is today. jontri.com is not involved, so nothing changes for these clients.
3. **If the mode is "When we're closed" or "Custom":** the number has no assistant attached. Its server URL points at jontri.com, so Vapi sends an `assistant-request` to `POST /api/vapi/inbound?c=<slug>&a=<assistantId>`.
4. jontri.com loads the client's schedule and computes `aiShouldAnswer(schedule, now)` in the client's time zone.
   - **true** → reply `{ "assistantId": "<a>" }` (the AI answers).
   - **false** → reply with a transfer to the off-hours number (exact shape confirmed in Task 1; see "Vapi unknowns").
5. **Fail open:** if anything goes wrong on our side (database error, missing config, unreadable schedule, our own 2.5-second budget exceeded), reply `{ "assistantId": "<a>" }` using the `a` query parameter.
   - This never needs the database.
   - Vapi ends the call if we error or take more than 7.5 seconds, so we must always answer in time.
6. **Requests not from Vapi:** if the request lacks our shared secret, return 401. Vapi always sends the secret, so only forged requests get this.

## Data

The schedule is stored in `client_configs.config["voice-agent"].schedule`. No database migration is needed.

```ts
type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type DayHours = { open: boolean; start: string; end: string }; // "HH:MM" 24h; end < start means it runs past midnight

interface VoiceSchedule {
  mode: "always" | "closed" | "custom";
  timezone: string;                   // IANA, e.g. "America/Denver"
  businessHours: Record<Day, DayHours>; // used by "closed": AI answers when the business is NOT open
  aiHours: Record<Day, DayHours>;       // used by "custom": AI answers during these hours
  offHoursNumber: string;             // E.164 "+1XXXXXXXXXX"; required unless mode is "always"
  history: { at: string; by: "owner" | "client"; summary: string }[]; // newest first, max 20
}
```

- **Defaults:**
  - Mode is `always`.
  - Time zone is the editor's browser time zone, falling back to `America/Denver`.
  - Business hours are Mon–Fri 08:00–17:00, closed Sat and Sun. AI hours default to the same values.
  - The off-hours number is pre-filled from the sign-up `transferNumber` when there is one.
- **Validation:**
  - Mode must be one of the three values.
  - The time zone must be valid (`Intl.DateTimeFormat` accepts it).
  - Times must be `HH:MM`, and an open day can't have start equal to end.
  - The off-hours number must be a valid US number and is normalized to E.164.
  - A mode other than `always` requires an off-hours number.
  - Unknown fields are dropped.
- **Loop warning:** if the off-hours number has the same digits as the client's business phone, both editors show a warning. Saving is still allowed, because a client who forwards only missed calls won't loop.

## Components

| Unit | Responsibility | Depends on |
|---|---|---|
| `src/lib/voice-schedule.ts` (pure) | Types, defaults, `validateSchedule`, `aiShouldAnswer(schedule, nowMs)`, `scheduleSummary`, `appendHistory`, `loopsToBusinessLine` | nothing |
| `src/lib/vapi.ts` (add) | `inboundServerUrl(origin, slug, assistantId)`, `phoneRoutingPatch(schedule, assistantId, serverUrl, secret)` → the PATCH body for `/phone-number/{id}`; `applyPhoneRouting(apiKey, phoneNumberId, patch)` | fetch |
| `POST /api/vapi/inbound` | Secret check, then the decision and reply, with fail-open | voice-schedule, supabase |
| `PUT /api/clients/[slug]/schedule` (admin) | Validate, save with history (`by: "owner"`), then apply routing in Vapi | voice-schedule, vapi |
| `PUT /api/portal/[token]/schedule` (public, token) | Same as above with `by: "client"`; rate-limited 10 per 10 minutes | voice-schedule, vapi |
| `ScheduleEditor.tsx` (shared client component) | Preset choice, weekday rows, time zone select, off-hours number, loop warning, history list; calls a `save(schedule)` prop | voice-schedule |
| Dashboard Work tab and portal voice card | Render `ScheduleEditor` with their own save endpoint | — |
| Phone-number route (existing) | After buying a number, apply routing if a schedule other than `always` is already saved | vapi |

- **Routing order on save:**
  1. Save the schedule first.
  2. If the client has a phone number and an assistant, PATCH the Vapi number.
  3. If the PATCH fails, the schedule stays saved and the editor shows "Saved, but Vapi didn't update. Try again." The Save button retries both steps.
- **The portal view** gets an allow-listed `schedule` on the voice card. It includes mode, time zone, both hour sets, the off-hours number and history. Nothing else from the config is exposed.

## Vapi unknowns (resolved in Task 1, before anything else is built)

Task 1 is a spike on the existing test number (708) 794-3482. It confirms three things:

1. **Detaching the assistant.** A PATCH of `/phone-number/{id}` with `assistantId: null` plus `server: { url, headers: { "x-jontri-secret": … } }` makes Vapi send `assistant-request` to our URL, with our header attached.
2. **Transfer reply.** The reply that sends the call to another number. The candidate is `{ "destination": { "type": "number", "number": "+1…" } }`.
   - **Fallback if Vapi rejects it:** reply with a transient assistant that has a one-line `firstMessage` ("Connecting you now") and `forwardingPhoneNumber`, which immediately transfers the call.
3. **Re-attaching.** A PATCH back to `assistantId: <id>, server: null` restores direct answering.

The spike's findings are written into the plan, and the code uses whatever Vapi actually accepts.

## Error handling summary

- Inbound decision: always answers within budget, failing open to the AI. Errors are logged with the slug, never the caller's number.
- Save endpoints: validation errors return 400 with a plain-English message. A Vapi update failure after a successful save returns 502 and keeps the saved schedule.
- Portal endpoint: an invalid token returns 404, and the same rate limit as feedback applies.

## Testing

- **Unit tests** (`voice-schedule.test.ts`):
  - Weekday and time in a time zone, including both DST changes (America/Denver, March and November).
  - Overnight ranges, the "closed" preset inverting business hours, closed days, and the "always" mode.
  - Validation rejects bad zones, times and numbers. Unknown fields are dropped, and history is capped at 20.
  - Loop detection.
- **Unit tests** (`provision-helpers.test.ts`): `phoneRoutingPatch` for each mode, and the inbound reply builder (answer, transfer, fail-open).
- **Live check** on the test number:
  - Set a custom schedule where now is "off", call, and confirm it rings the off-hours number.
  - Switch to 24/7, call, and confirm the AI answers.
  - Break the secret, and confirm a forged request gets 401 while real calls still work.
- **Screenshots** of the editor on the dashboard and the portal, desktop and mobile, in two rounds.

## Out of scope

- Holiday or one-off dates.
- More than one time range per day (for example a lunch break).
- Different off-hours numbers by time of day.
- SMS notifications about schedule changes.
