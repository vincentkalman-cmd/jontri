# Dashboard + client portal redesign — design

Date: 2026-12-01
Status: approved in conversation (sections 1–4), awaiting written-spec review

## Goal

Give the owner dashboard and the client portal the look and feel of the reference screenshots
(Hubflo ad: dark green-black, layered glows, glass cards, sidebar app shell, big KPI tiles, a glowing
"workforce" map, a step bar for clients). Add three owner pages (Home, Workforce, Billing) and turn the
client portal into a step-by-step flow. Then build 3b (domains + go-live) on top of the new shell.

The reference is used for look and feel only: no Hubflo name, logo, copy or screen is reproduced.

## Decisions (from the user)

- Redesign before 3b, so 3b's portal screens are built once, in the new style.
- Both the dashboard and the client portal are dark.
- The portal uses the client's existing steps; agreement signing and document uploads are later roadmap items.
- Owner pages: Home, Workforce and Billing.
- Approach A: real routes under `/dashboard/*` with a shared layout (not one page with view state).
- Colour: keep Jontri aqua (`#35e0c2`) as the accent, on a deeper green-black base (user did not object
  to the recommendation; can switch to a greener accent later by changing tokens only).

## Out of scope

- The public jontri.com pages (homepage, pricing, sign-in, reset-password, mockup, site-preview) keep
  their current look. Memory rule: public-facing pages are not changed without explicit approval.
- Any API behaviour, the review gate, approve/changes rules, billing logic, the weekly audit logic.
  This is layout, look and three read-only owner pages.
- Agreement signing, document uploads, Billing write actions (refunds, edits, cancellations stay in Stripe).

## Design tokens and surfaces

Scoped to the app (dashboard + portal), not the marketing site: a wrapper class (`.app-shell`) or the
shared layouts set these, so `globals.css` marketing tokens keep their values.

- Base: `#040907` (green-black). Raised: `#0a1411`. Floating: `#0f1c18` (modals, menus).
- Accent: existing `--color-accent` aqua; secondary glow green `#3ee08f` used only in gradients/glows.
- Status: healthy = aqua, waiting/needs setup = amber `#f2b24c`, flagged/error = red `#ff7a6b`,
  paused = muted text.
- Background: two or three layered radial gradients (aqua top-left, green bottom-right, faint centre)
  plus an SVG-noise grain layer at low opacity, fixed behind content.
- Cards: three depths (base, raised, floating). Glass = translucent raised colour + 1px inner highlight
  (`inset 0 1px 0 rgba(255,255,255,.06)`) + layered aqua-tinted low-opacity shadow. No flat `shadow-md`.
- Type: Bricolage for headings and big numbers (tight tracking, tabular numerals), Inter for body
  (line-height ≥ 1.5), JetBrains Mono for small meta labels.
- Motion: only `transform` and `opacity`, spring-style easing, 150–300ms; `prefers-reduced-motion`
  turns them off. Never `transition-all`.
- Every clickable element has hover, focus-visible (aqua outline) and active states; touch targets ≥ 44px.
- Text contrast ≥ 4.5:1 on all three surfaces.

## Section 1 — Shell and Home

### Shell (`src/app/dashboard/layout.tsx`, client sidebar component)

- Left sidebar: Jontri mark; nav Home, Review (count badge), Clients, Workforce, Billing, Outreach,
  Leads, Packages; sign-out at the bottom. Active item glows aqua (`aria-current="page"`).
- Top bar: page title + **New client** and **Quick deploy** buttons on every page (the modals move into
  the layout so they work everywhere; after a create/deploy the current page refreshes its data).
- Under 1024px the sidebar becomes a slide-over opened by a menu button (focus trapped, Escape closes).
- No `SiteNav`/`SiteFooter` on dashboard pages.
- Routes:
  - `/dashboard` → Home
  - `/dashboard/review`, `/dashboard/clients`, `/dashboard/workforce`, `/dashboard/billing`,
    `/dashboard/outreach`, `/dashboard/leads`, `/dashboard/packages` (Packages page also holds the
    à-la-carte grid that was the "Automations" tab, as a toggle on the page).
- Back-compat: `/dashboard?view=<x>` redirects to `/dashboard/<x>` (the "drafts ready" email uses
  `?view=review`). Unknown `view` values go to Home.
- Owner auth stays exactly as today (whatever currently guards `/dashboard` and `/api/*` owner routes
  guards every new route and API).
- Existing panels (ClientList/ClientDetail, ReviewPanel, OutreachDashboard, LeadsPanel, TierSelector,
  AlaCarteGrid, modals) move onto their pages unchanged in behaviour and are restyled to the tokens.

### Home (`/dashboard`)

- Greeting: "Good morning/afternoon/evening, Vince" (owner's local time, computed client-side), today's
  date, a glowing orb (CSS radial gradients, animated with transform/opacity only).
- Four tiles:
  1. **Active clients**: clients in stages building/review/live, shown as "N of M".
  2. **Monthly revenue**: sum of active Stripe subscriptions' monthly amounts (same source as Billing).
     No Stripe key → "Connect Stripe" with a link to Billing.
  3. **Waiting on you**: review cards of kind `review` + open weekly-audit alerts (same count as the
     Review badge). Clicking opens `/dashboard/review`.
  4. **Conversations this week**: chatbot conversations from `chat_events` (kind `conversation`, last 7
     days) + receptionist calls from each client's latest `weekly_audits` voice check (labelled
     "calls as of last audit"). No live Vapi calls on page load.
- **Needs attention** list (max 8, most urgent first): failed builds (`status: error` review cards),
  open audit alerts, past-due clients (`billing_status = past_due`), clients whose services are
  `needs_setup`. Each row links to where it's fixed.
- **Recent activity** (last 10): sign-ups (client `created_at`), owner approvals (`reviewed_at`),
  builds (`built_at`), client website approvals. Derived from stored timestamps only.
- One server endpoint `GET /api/dashboard/home` returns all of this; each block has its own
  `ok`/`error` so a failing source shows "—" + "couldn't load" on that tile only.

## Section 2 — Workforce (`/dashboard/workforce`)

- Tiles: **AI workers running** (review services with status `active` on non-paused clients),
  **Health** (share whose latest weekly check passed), **Conversations this week** (same figure as Home),
  **Next weekly audit** (next Monday 14:00 UTC, shown in local time).
- Map: centre ring with overall health %; one node per service kind (Chatbots, AI receptionists,
  Websites, SEO audits, AI search reports) showing running / healthy counts. Connector lines: aqua when
  all healthy, amber when any are waiting on setup, red when any are flagged. Built as inline SVG +
  positioned HTML nodes; nodes are buttons that filter the list (`aria-pressed`).
- List: one row per client per service: status (healthy / needs setup / flagged / building / paused),
  last weekly check result + date, link to the client and, when flagged, to the alert in Review.
- Under 768px the map becomes a stack of node cards with the same numbers.
- Paused clients are shown greyed out and excluded from health. No running services → empty state
  pointing to **New client**.
- Data: `clients.services` + latest `weekly_audits` row per slug, via `GET /api/dashboard/workforce`.
  A pure function (`workforce.ts`) turns rows into node counts, health and list rows (unit-tested).

## Section 3 — Billing (`/dashboard/billing`)

- Tiles: **Monthly revenue** (active subscriptions normalised to monthly), **Collected this month**
  (paid invoices this calendar month), **Past due** (open invoices past due date: amount + client count),
  **Avg. days to pay** (paid invoices in the last 90 days: paid_at − created, rounded).
- Chart: bars for the last 12 calendar months of paid invoice totals; current month highlighted;
  hover/tap/focus shows the exact amount. Each bar has an accessible label; a visually hidden table
  repeats the numbers.
- Lists: Past due (client, amount, days late, Stripe hosted-invoice link), Upcoming renewals in the
  next 30 days (client, date, amount), Recent payments (last 10). Client names link to
  `/dashboard/clients?client=<slug>` when the Stripe customer matches a client; otherwise the Stripe
  customer name/email is shown.
- Data: read-only Stripe calls on the server (`GET /api/dashboard/billing`): subscriptions (active,
  past_due), invoices (last 12 months, paginated), matched to clients by `stripe_customer_id`.
  Cached in memory for 5 minutes per server instance; a `?refresh=1` bypasses it.
- "Test mode" badge when the key starts with `sk_test_`.
- No key → a single "Connect Stripe" card listing the setup steps. Stripe error → "Couldn't load
  billing" + Retry; the rest of the dashboard is unaffected.
- A pure module (`billing-stats.ts`) computes tiles, monthly buckets, past-due and renewals from plain
  invoice/subscription objects (unit-tested; amounts in cents, currency USD).

## Section 4 — Client portal (`/p/[token]`, `/portal`)

Same dark tokens, calmer density (fewer numbers, one task at a time).

- Step bar: **Welcome → Payment → Details → Build → Review → Live**. Done steps show a check, the
  current one glows aqua, later ones are dimmed. Done steps can be opened to look back; later steps
  cannot. On phones the bar shows "Step N of 6 · <name>" with a thin progress line.
- The current step is derived, never stored. A pure function `portalStep(input)` (unit-tested) decides:
  - stage `live` → Live
  - stage `paused` → Live (Overview shows the paused notice)
  - stage `review` → Review
  - stage `building` → Build
  - stages `signed_up` / `kickoff` / `proposal`:
    - payment required and not paid → Payment (Welcome is shown first on the first visit only:
      a local "seen" flag; if storage is unavailable, Welcome is skipped)
    - otherwise anything required still missing (website URL / phone choice / forwarding) → Details
    - otherwise → Build
- Panels:
  - **Welcome**: "Hi {business}, here's how this works", the six steps in plain words, Continue.
  - **Payment**: the existing BillingCard restyled as an invoice card (amount due, what it covers,
    Pay → Stripe Checkout). Skipped when paid.
  - **Details**: existing "What we need from you" items (AddWebsite, PhoneChoice, ForwardingHelp) as
    cards that tick off when done; Continue enabled when nothing required is missing.
  - **Build**: per-service rows (building → ready) using only what the portal is already allowed to
    show; copy explains the owner checks everything first and an email comes when it's ready. Drafts are
    never shown or named in more detail than today's portal does.
  - **Review**: Try it yourself (approved chatbot/voice testers), WebsiteReview, and the existing
    approve / request-changes box.
  - **Live**: step bar steps aside; tabs **Overview** (what's running, this week's chats and calls,
    "Want something changed?", paused notice when paused), **Services** (AI crew cards), **Website**
    (preview/status), **Billing** (status + Stripe customer-portal button).
- `/portal` "Choose a business" and the sign-out button are restyled to match.
- Unchanged: every API route, `portal-view.ts` visibility rules, the review gate (clients never see an
  unapproved draft), the website owner/client token split.

## Error handling

- Each new owner API returns per-block `{ ok, data | error }`; the UI renders the blocks that loaded.
- Client-side fetch failures show inline "Couldn't load — Retry", never a blank page.
- Owner APIs reject non-owners with 401 exactly like existing owner routes.

## Testing

- Unit (node test runner, pure modules): `workforce.ts`, `billing-stats.ts`, `portal-step.ts`,
  `dashboard-home.ts` (needs-attention ordering, activity merge), legacy `?view=` redirect mapping.
- Existing 203 tests stay green; eslint 0 errors; `next build` succeeds.
- Visual: screenshots on localhost:3100 of Home, Workforce, Billing (with and without Stripe), Clients,
  Review, and each portal step at 1280 and 375 wide, compared against the reference images; at least
  two rounds. Checks: no horizontal scroll at 375, visible focus rings, contrast, reduced-motion.

## Order after this

3b (domains + go-live) builds its portal "Connect your domain" step and its dashboard pieces inside the
new shell.
