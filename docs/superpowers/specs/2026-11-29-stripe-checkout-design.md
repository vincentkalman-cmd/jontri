# Stripe Checkout at sign-up (Build 1 of the hands-off delivery roadmap)

**Status:** approved in conversation 2026-11-29 (flow "Part 1" + option D pricing). This spec adds the technical detail.

## Why

Jontri should run hands-off from sign-up until Vince reviews the finished work. Today a sign-up is saved as `billing_status = "unpaid"` and nothing charges the client. This build makes clients pay online, and gives later builds (auto-start setup, review queue) a reliable "paid" signal.

Roadmap context (each its own spec, in this order): 1 Payment (this) → 2 Auto-start + owner review queue → 3 Website build → 4 Monthly report → 5 Review management → 6 Follow-up sequences → 7 Prospecting for clients → 8 AI estimating → 9 Custom workflows. Out of scope here: anything that starts setup automatically (Build 2).

## What the user gets

### Tier 1 / Tier 2 sign-up
1. Sign-up form is unchanged. The client row and portal are created as today.
2. The API returns a Stripe Checkout URL and the form sends the browser straight there. Checkout is a monthly subscription at the package price ($1,500 or $3,000 a month) with a promo code box.
3. After paying, Stripe returns them to their portal with `?paid=1`. The portal says "Payment received ✓". If the webhook hasn't arrived yet, it says "Thanks! Your payment is processing."
4. The webhook marks the client `paid`, saves the Stripe customer and subscription ids, sets `paid_at`, and emails Vince "💰 {business} paid ${amount}". The amount is what was actually charged, so it's $750 when the founding code was used.
5. If they leave checkout without paying, the client stays `unpaid`. The portal shows a **Finish payment** button, which makes a fresh Checkout session. The sign-up emails go out as today, either way.

### Founding-client code (option D)
- Checkout has `allow_promotion_codes: true`.
- Vince creates the code once in the Stripe dashboard:
  - **Coupon:** $750 off, duration "once".
  - **Promotion code:** `FOUNDING`, optionally limited by number of uses or expiry date.
- No code changes are needed to add or retire codes. The code works on any package.

### Tier 3 / custom
- There's no checkout at sign-up (stage `proposal`, `billing_status` null, as today).
- After the proposal call, Vince opens the client in the dashboard → **Send payment link** → enters the monthly price (whole dollars, $100–$50,000).
- The server saves `monthly_rate`, sets `billing_status = "unpaid"`, and emails the client a "Your Jontri plan is ready: ${price}/mo" email with a **Pay now** link.
- The link goes to their portal (`/p/{token}?pay=1`), which immediately starts a fresh Checkout session. Raw Stripe links expire after 24 hours, so the email never contains one.
- From there it works the same as the Tier 1/2 flow.

### Later billing events
| Stripe event | Client `billing_status` | Email to Vince |
|---|---|---|
| `checkout.session.completed` (subscription) | `paid` (+ ids, `paid_at`) | "💰 {business} paid $X" |
| `invoice.paid` | `paid` (recovers from `past_due`) | none for renewals |
| `invoice.payment_failed` | `past_due` | "⚠️ Payment failed: {business}" |
| `customer.subscription.updated` | maps Stripe status: active/trialing → `paid`, past_due/unpaid → `past_due`, canceled → `canceled` | only when it changes to `canceled` |
| `customer.subscription.deleted` | `canceled` | "{business} canceled" |

- Stripe's own retries and dunning emails handle declined cards.
- Services are never switched off automatically. Vince decides.

### Portal billing card
Shown only when `billing_status` is not null:
- `unpaid`: "Finish setting up your payment" → **Finish payment**.
- `paid`: "Billing active ✓" → **Manage billing**, which opens the Stripe Customer Portal. There the client can update their card, see and download invoices, or cancel.
- `past_due`: "Your last payment didn't go through" → **Update payment**, which opens the Customer Portal.
- `canceled`: "Your plan is canceled. Reply to any Jontri email to restart." No button.

### Dashboard
- The client list and client detail show a billing badge: Unpaid / Paid / Past due / Canceled / (none).
- Client detail gets **Send payment link** for clients with no active subscription. It shows the price field and confirms before sending.

## Technical design

### Dependencies and config
- npm `stripe` (official SDK), used only server-side.
- Environment variables:
  - `STRIPE_SECRET_KEY` (`sk_test_…` first, `sk_live_…` later)
  - `STRIPE_WEBHOOK_SECRET` (`whsec_…`)
- **If `STRIPE_SECRET_KEY` is unset**, sign-up still works exactly as today: no `checkoutUrl` is returned, and the portal's Finish payment button reports "Online payment isn't set up yet. We'll email you a payment link."
- **If the webhook secret is unset**, the webhook returns 503.

### Units
- `src/lib/billing.ts`. Pure, imports types only, tested.
  - `BILLING_STATUSES`, `isBillingStatus`.
  - `statusFromSubscription(stripeStatus: string): BillingStatus | null`
  - `checkoutParams({ slug, email, productName, amountCents, portalUrl })`. Returns the Checkout session create params:
    - `mode: "subscription"`
    - `line_items: [{ price_data: { currency: "usd", unit_amount, recurring: { interval: "month" }, product_data: { name } }, quantity: 1 }]`
    - `customer_email`
    - `client_reference_id: slug`
    - `subscription_data.metadata.slug` and `metadata.slug`
    - `allow_promotion_codes: true`
    - `success_url: portalUrl + "?paid=1"`, `cancel_url: portalUrl`
  - `parseMonthlyDollars(v: unknown)`. Returns a whole number from 100 to 50000, or null.
  - `fixedTierAmountCents(tierId)`. Returns the tier's `monthlyRateCents` for tier-1/tier-2 and null otherwise. This is a thin wrapper used by checkout.
- `src/lib/stripe.ts`. `getStripe(): Stripe | null`, built lazily from the environment.
- `src/lib/billing-store.ts`. Server side.
  - `createCheckoutForClient(client, origin)`. Picks the amount:
    - fixed tier → `fixedTierAmountCents`
    - custom → `monthly_rate * 100` (and only when `monthly_rate > 0`)

    Then it calls the Stripe API and returns `{ url } | { error }`. It refuses when the client already has an active subscription (`billing_status` is `paid` or `past_due` and there's a `stripe_subscription_id`).
  - `applyStripeEvent(event)`. Updates the database and sends owner emails per the table above. Matching:
    - The checkout session matches by `client_reference_id`.
    - Invoice and subscription events match by `stripe_subscription_id`, falling back to `metadata.slug`.
- **Owner and client emails** go in `lifecycle-emails.ts`:
  - `ownerPaymentEmail({ kind: "paid" | "failed" | "canceled", business, amountCents?, dashboardUrl })`
  - `clientPaymentLinkEmail({ contactName, business, monthlyDollars, payUrl })`

### Endpoints
- **`POST /api/onboarding`** (existing). After a successful tier-1/tier-2 insert, it calls `createCheckoutForClient`.
  - The response gains an optional `checkoutUrl`.
  - A failure only logs, and the response is unchanged.
  - `OnboardingForm` does `window.location.assign(checkoutUrl)` when one is present. Otherwise it shows today's done screen.
- **`POST /api/portal/[token]/checkout`**. Public, by portal token.
  - Rate limit: 5 per 10 minutes.
  - Returns `{ url }`. Gives a 409 if they're already subscribed, and a 400 if there's no price yet.
- **`POST /api/portal/[token]/billing-portal`**. Public, by portal token.
  - Rate limit: 5 per 10 minutes.
  - Needs `stripe_customer_id`. Creates a Customer Portal session with `return_url` set to the portal, and returns `{ url }`.
- **`POST /api/clients/[slug]/payment-link`**. Admin only, through the existing `/api/clients` middleware.
  - Body: `{ monthlyRate }`.
  - Validates with `parseMonthlyDollars`, saves `monthly_rate`, sets `billing_status = "unpaid"` and `billing_type = "a-la-carte"` unless it's a tier, emails the client, and returns `{ sent }`.
  - Gives a 409 if they're already subscribed.
- **`POST /api/stripe/webhook`**. Public.
  - Reads the raw body with `request.text()` and checks it with `stripe.webhooks.constructEvent(body, signature, secret)`.
  - A bad signature gets a 400.
  - Idempotency: if the event id is already in `stripe_events`, it returns 200 and does nothing. Otherwise it applies the event, then inserts the event id.
  - A database error during apply returns 500 so Stripe retries. The id isn't recorded in that case.
  - Unknown event types return 200.

### Portal page
- `/p/[token]` passes `billing_status`, `stripe_customer_id` presence and `monthly_rate` to `PortalView`, which renders the billing card.
- `?paid=1` shows the received/processing banner.
- `?pay=1` auto-starts checkout when the status is `unpaid`.

### Migration (Vince runs it in the Supabase SQL editor)
`supabase/migrations/20261129_stripe_billing.sql`:
- `alter table clients add column if not exists paid_at timestamptz;`
- `stripe_customer_id` and `stripe_subscription_id` already exist from the lifecycle migration.
- Check constraint `clients_billing_status_check`: `billing_status is null or billing_status in ('unpaid','paid','past_due','canceled')`.
- `create table stripe_events (id text primary key, type text not null, received_at timestamptz not null default now());` with RLS enabled and no policies, since only the service role uses it.

### Stripe setup Vince does once
1. **Developers → API keys.** Copy the test secret key into Vercel as `STRIPE_SECRET_KEY`.
2. **Developers → Webhooks → Add endpoint.**
   - URL: `https://jontri.com/api/stripe/webhook`
   - Events: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`

   Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
3. **Settings → Billing → Customer portal.** Turn it on, allowing payment method updates, invoice history and cancellation.
4. **Products → Coupons.** $750 off, once, with promotion code `FOUNDING`.
5. **Redeploy.** Test with card 4242 4242 4242 4242. Then repeat steps 1–2 with live mode keys.

## Security
- The browser never sends prices. Amounts come only from `tiers.ts` or the admin-set `monthly_rate`.
- The webhook is the only thing that sets `paid`. `?paid=1` only changes the banner text.
- Portal endpoints are scoped to the token's own client and rate-limited. The admin payment-link endpoint sits behind the existing JWT middleware.
- Webhook signatures are verified on the raw body, and processing is idempotent on the event id.
- No Stripe keys go in the repo or `.env.local` commits.

## Testing
- **Unit tests (node test runner)** for `billing.ts`:
  - status mapping
  - checkout params (amount, `client_reference_id`, promo codes on, URLs)
  - `parseMonthlyDollars` bounds and junk input
  - fixed tier amounts and non-fixed tiers returning null
- **Webhook handler test.** Build a signed payload with `stripe.webhooks.generateTestHeaderString` against a test secret and check:
  - a bad signature gets a 400
  - a duplicate event id is a no-op
  - (Database calls are exercised in the local manual test below.)
- **Local manual test with test keys:**
  - Sign up for Tier 1, pay with 4242 and the `FOUNDING` code, and check the status goes to `paid` with an owner email logged. Use the Stripe CLI `stripe listen` if Vince installs it; otherwise test the webhook on the production deployment while still in test mode.
  - Click Finish payment after abandoning checkout.
  - Send a payment link for a custom client.
  - Open Manage billing.
- Run `npm test` and lint, and run `next build` with the dev server stopped.

## Not in this build
- Automatically starting setup when paid (Build 2).
- Switching services off when a client cancels or doesn't pay.
- Annual billing and setup fees.
- Proration when changing packages. Vince handles package changes in the Stripe dashboard.
- Tax collection. Turn on Stripe Tax later if needed.
