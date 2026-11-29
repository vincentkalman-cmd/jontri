# Auto-start setup and owner review queue (Build 2 of the hands-off delivery roadmap)

**Status:** approved in conversation on 2026-11-29: Part 1 (flow) and Part 2 (technical). Decisions:
- Approval is one service at a time.
- "Request changes" means the AI rebuilds the service using Vince's note.
- A phone number is never bought automatically. The client chooses after the voice agent is approved.

## Why

Vince wants Jontri hands-off from sign-up until the finished work goes out: every service is built automatically, waits for his review, and reaches the client only after he approves it.

- **Build 1 (Stripe Checkout, live)** gives a reliable "paid" signal.
- **This build** starts the setup on payment and adds the review gate.

Later builds (website, monthly report, review management…) will put their own drafts into the same queue.

## What changes for people

### Payment starts the build
- When a client's **first** payment completes (the webhook applies `checkout.session.completed`), setup starts in the background for every auto service the client has: `chatbot`, `voice-agent`, `seo-audit`, `ai-seo`. It's the same provisioning code as **Set up all**.
- It runs only when **nothing has been built yet**, meaning every service status is still `pending`. Renewals, webhook redeliveries and a duplicate checkout never rebuild.
- The stage moves to `building` (from `signed_up`, `kickoff` or `proposal`). The portal's existing timeline then shows Building.
- **When setup finishes,** Vince gets one email: "{business}: {n} drafts ready to review" (plus "{m} waiting on the client" when any service needs info). The email has a button to the dashboard Review tab.
- **Manual services** (prospector, review-mgmt, and the rest) aren't built here. They keep today's checklist behaviour.
- **The "Set up all" button stays.** It now produces drafts for review as well.

### Drafts and the Review tab
- **Every result from auto setup or Set up all is a draft.** The client's portal shows the service with status "In progress" but none of its results (embed code, phone number, scores, fixes, recommendations) until Vince approves.
- **A new dashboard tab, Review,** lists each draft card across all clients, oldest first. Each card shows the client name, the service, when it was built, and:
  - **Chatbot:** an inline test chat box that posts to `/api/chat` with that client's slug, so Vince can ask questions.
  - **Voice agent:** a **Talk to it** button that starts a browser call to the client's assistant (the Vapi web SDK and `NEXT_PUBLIC_VAPI_PUBLIC_KEY`, like the homepage demo). If the public key isn't set, or the assistant was built with the client's own Vapi key, the card says "Test by phone after a number is set up" instead.
  - **SEO audit:** the scores and the fix list exactly as the client would see them.
  - **AI search:** the score and the recommendations exactly as the client would see them.
  - **Any service with status `needs_setup`:** a "Waiting on client: {what's missing}" card with no Approve button.
  - **Any service with status `error`:** a "Build failed: {detail}" card with **Rebuild**.
- **Approve & send:**
  - The service is marked approved, and its results appear in the portal.
  - The client gets "Your {service label} is ready", with a portal link and one line on what to do next. For the chatbot, that's "add this code to your site, or reply and we'll do it". For the voice agent, it's "choose how calls reach your AI receptionist".
  - When **every auto service** on the client is approved and the stage is `building`, the stage moves to `review` and the existing "ready for your approval" client email is sent. This matches what happens today when Vince sets Review by hand.
- **Request changes:**
  - Vince types a note (required, up to 1,000 characters).
  - The note is appended to that service's standing instructions (`config[service].ownerInstructions`, newest last, capped at 4,000 characters in total), and the service is marked `changes`.
  - The service rebuilds in the background:
    - **Chatbot:** the chat system prompt includes the instructions on every answer, so the rebuild only refreshes metadata.
    - **Voice agent:** the assistant is updated with the instructions in its prompt.
    - **SEO audit and AI search:** the report is re-run, then a short Claude pass rewrites the fix list or recommendations following the instructions. The scores never change.
  - The new result comes back as a fresh draft, and any earlier approval of that service is cleared.

### Client side
- **After the voice agent is approved,** the portal's voice section asks "How should calls reach your AI receptionist?"
  - **Keep my current number:** they'll forward their existing line to an AI number. Customers keep dialling the number they know.
  - **Get a new number:** the AI number becomes the number they publish.
  - Both choices need an AI number, so either one is saved and emails Vince "{business} chose {keep / new}: get their AI phone number", with a dashboard link. He buys it with the existing Get phone number button. Nothing is bought automatically.
  - Once a number exists, the portal shows the existing forwarding instructions (keep) or "Your new number" (new).
  - The choice can be changed until a number is bought.
- **If a service is waiting on a missing website,** the portal's "What we need from you" area shows an **Add your website** box.
  - Saving it stores the URL on the client's service configs.
  - It rebuilds every auto service that was `needs_setup` because of the missing website, as new drafts.
  - It's rate-limited and validated like the sign-up form.

### Existing clients
- Services with no review field are treated as approved, so Jontri Consulting and the voice test client look exactly as they do today.

## Technical design

### Data
- **Each service record** in `clients.services[service]` gains optional fields:
  - `review: "draft" | "approved" | "changes"`
  - `reviewed_at`
  - `built_at`
- **No migration is needed** (it's JSON).
- **Instructions and the phone choice** live in the service's config in `client_configs.config`:
  - `config[service].ownerInstructions: string`
  - `config["voice-agent"].phoneChoice: "keep" | "new"` plus `phoneChoiceAt`

### Pure module `src/lib/review.ts` (tested)
- `reviewState(svc)`: `"approved"` when `review` is missing (legacy), otherwise the stored value.
- `isVisibleToClient(svc)`: `reviewState === "approved"`.
- `shouldAutoStart(services, stage)`: true when there's at least one auto service, every auto service status is `pending`, and the stage is `signed_up`, `kickoff` or `proposal`.
- `draftCards(clients)`: builds the Review tab list. Ordered oldest `built_at` first. Includes drafts, `needs_setup` and `error`; excludes approved.
- `stageAfterApproval(services, stage)`: returns `"review"` when stage is `building` and every auto service is approved, otherwise the stage unchanged.
- `appendInstruction(existing, note)`: trims the note, appends it, caps the total at 4,000 characters (dropping the oldest notes first), and rejects an empty note.
- `missingWebsiteServices(services)`: the auto services in `needs_setup` whose detail says the website is missing.
- `serviceLabel(key)`.

### Shared setup runner `src/lib/client-setup.ts`
- `runClientSetup(slug, origin, { services?, asDraft: true })` is extracted from the current `setup-all` route body:
  - provision
  - fresh re-read and merge
  - checklist rebuild
  - voice re-route on a new assistant id
  - stage move

  On top of that, it stamps `review: "draft"` and `built_at` on every result.
- `setup-all` becomes a thin wrapper around it.
- `mergeSetupResults` gains the review stamping through a small pure helper in `review.ts`: `stampDraft(results, now)`.

### Triggers
- **Webhook.** `applyBillingAction` returns `{ startSetup?: string }` (the slug) when it applies a first `checkout.session.completed`.
  - The webhook route calls `after(() => autoSetup(slug, origin))`, where `autoSetup` re-reads the client, checks `shouldAutoStart`, runs `runClientSetup`, and emails Vince.
  - The webhook route sets `maxDuration = 300`.
  - The webhook still answers Stripe straight away.
- **Request changes / Rebuild** happen in `POST /api/review/[slug]/[service]`:
  - Body `{ action: "approve" | "changes" | "rebuild", note? }`. Admin only, so `/api/review` is added to the middleware's protected paths and matcher.
  - `approve` is synchronous.
  - `changes` and `rebuild` mark the service, save the note, return 202, then `after()` runs `runClientSetup(slug, origin, { services: [service] })`.
- **Add your website** is `POST /api/portal/[token]/website`. It's public by token, rate-limited at 5 per 10 minutes, and uses `normalizeUserUrl`. After saving it does `after(runClientSetup(... missingWebsiteServices ...))`.
- **Phone choice** is `POST /api/portal/[token]/phone-choice` with `{ choice: "keep" | "new" }`. It's public by token, rate-limited, allowed only when the voice agent is approved and no AI number exists yet, and emails Vince on either choice.
- **Review list** is `GET /api/review`, admin only. It returns `draftCards` built from all clients plus the card data:
  - the scores, fixes and recommendations from the config
  - the assistant id
  - whether an in-browser test is possible (the assistant was created with the platform Vapi key)

### Instructions reach the builders
- **Chat** (`/api/chat`): when `config.chatbot.ownerInstructions` is set, it's added to the system prompt under "Instructions from the business (always follow these)", before the website knowledge.
- **Voice** (`buildVoicePrompt`): `VoiceAgentInput` gains `instructions?: string`, which is rendered as a section in the prompt. `provisionVoiceAgent` passes `cfg.ownerInstructions`.
- **SEO and AI search:** after the normal run, if `ownerInstructions` is set, `reviseList(items, instructions)` asks Claude (`claude-sonnet-5-5`, no retries, 45-second timeout) to return the rewritten list as JSON.
  - Each item keeps the same shape (`{label, fix}` for SEO, strings for AI search), and the result is capped at 8 items.
  - If the call fails, the original list is kept and the failure is logged in the card's detail.

### Portal changes
- `buildServiceViews` drops result fields for services where `isVisibleToClient` is false. Status shows as `pending` ("In progress").
- The voice section renders the phone choice only when the voice agent is visible.
- The needs box gains Add your website when `missingWebsiteServices` isn't empty.

### Emails (`lifecycle-emails.ts`, tested)
- `ownerDraftsReadyEmail({ business, drafts, waiting, reviewUrl })`
- `clientServiceReadyEmail({ contactName, business, serviceKey, portalUrl })`. Per-service next-step line.
- `ownerPhoneChoiceEmail({ business, dashboardUrl })`

### Dashboard
- `DashboardHeader` gets a **Review** tab with a count badge, from `/api/review`.
- `ReviewPanel` renders the cards:
  - `ChatTester`: input, message list, posts `{slug, message, history}`.
  - `VoiceTester`: dynamic import of `@vapi-ai/web`, start/stop, shows status.
  - Report cards.
  - Each card has Approve & send / Request changes (a textarea and Send) / Rebuild.
  - Optimistic removal on approve; refetch afterwards.

## Error handling
- **Auto setup failing part-way** leaves the failed services as `error` cards with **Rebuild**. Vince still gets the drafts-ready email listing the failures.
- **A function timeout during auto setup** leaves services `pending`. The daily cron (already in place) also re-runs `autoSetup` for paid clients that are still all-pending and more than 15 minutes past `paid_at`, so a missed run recovers within a day.
- **Approve** on a service that changed underneath (a rebuild in progress, `review !== "draft"`) gets a 409: "This was rebuilt. Refresh to see the new draft."
- **Client emails** never block approval. A failed send shows "Approved, but the email didn't send" on the card.

## Security
- `/api/review/*` is protected by the existing JWT middleware.
- The portal endpoints are token-scoped and rate-limited. The website URL goes through `normalizeUserUrl` and the existing `safeFetchPage` SSRF guard used by provisioning.
- Notes are treated as data in prompts, inside an instructions section. The chatbot prompt already tells the model to stay on topic. Notes are written only by the owner.
- Draft results never reach the portal or the public views (`buildServiceViews` is the single gate).

## Testing
- **Unit tests** for `review.ts`:
  - legacy approved
  - visibility
  - `shouldAutoStart` (all pending, stage rules, no auto services, a renewal after a build)
  - `draftCards` ordering and filtering
  - `stageAfterApproval`
  - `appendInstruction` (append, cap, drop oldest, empty rejected)
  - `missingWebsiteServices`
  - `stampDraft`
- **`portal-view` tests:** draft results are hidden; approved and legacy results are shown.
- **`buildVoicePrompt` test:** instructions are included.
- **Email tests:** escaping, subject, per-service next step.
- **`planStripeEvent` / store:** `startSetup` is returned only on a first apply. This is exercised through the pure `checkoutOutcome` "apply" path plus the webhook manual test.
- **Local manual test** on the test client:
  - reset its services to pending
  - simulate a signed `checkout.session.completed`
  - see the drafts appear
  - test chat
  - approve one service and check the portal shows it
  - Request changes on SEO and see the rewritten fixes
- Then `npm test`, lint, and `next build` with the dev server stopped. Two screenshot rounds of the Review tab and the portal phone choice.

## Not in this build
- Building the manual services (website, reports, reviews, follow-ups and the rest): Builds 3–9.
- Buying phone numbers automatically.
- The client editing anything besides their website and phone choice.
- Multi-user review or audit history beyond `reviewed_at`.
