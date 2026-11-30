# Stripe Checkout at Sign-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tier 1 and Tier 2 clients pay at sign-up through Stripe Checkout (with a FOUNDING promo code). Tier 3 and custom clients get an emailed payment link that the owner sends from the dashboard. A signed Stripe webhook keeps `clients.billing_status` up to date and emails the owner.

**Architecture:**
- Pure rules go in `src/lib/billing.ts` and are unit-tested: statuses, checkout params, mapping each webhook event to a `BillingAction`, and the Stripe signature check (using node:crypto).
- `src/lib/billing-store.ts` does the I/O: Stripe API calls through the `stripe` SDK, Supabase updates and owner emails.
- Thin route handlers:
  - onboarding: adds `checkoutUrl`
  - `/api/portal/[token]/checkout`
  - `/api/portal/[token]/billing-portal`
  - `/api/clients/[slug]/payment-link`
  - `/api/stripe/webhook`
- Two UI components: the portal `BillingCard` and the dashboard `BillingControls`.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4 tokens, Supabase (service role), `stripe` npm SDK, nodemailer through `sendMail`, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-29-stripe-checkout-design.md`

## Global Constraints

- **Billing statuses** are exactly: `unpaid`, `paid`, `past_due`, `canceled`, or null for custom clients with no price yet.
- **The browser never sends a price.** The amount is `monthly_rate × 100` when `monthly_rate > 0`, otherwise the fixed tier price from `tiers.ts`. The payment-link endpoint is the only writer of a custom `monthly_rate`, and it's admin-only.
- **Only the verified webhook sets `paid`.** `?paid=1` only changes banner text.
- **Payment-link price:** whole dollars, 100–50000.
- **Checkout session:** `mode: "subscription"`, `allow_promotion_codes: true`, `client_reference_id = slug`, `metadata.slug` and `subscription_data.metadata.slug`, `success_url = portalUrl + "?paid=1"`, `cancel_url = portalUrl`.
- **Emails never link raw Stripe URLs.** The payment-link email goes to `/p/{token}?pay=1`.
- **Environment variables:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. With no secret key, sign-up works as today, and checkout endpoints return 503 with "Online payment isn't set up yet. We'll email you a payment link." With no webhook secret, the webhook returns 503.
- **Services are never switched off automatically.**
- **Repo rules:**
  - Tested modules import only `node:*` or `import type`. Tests import siblings with a `.ts` extension. `npm test` runs `node --test "src/**/*.test.ts"`.
  - Never use `transition-all`, and never use default Tailwind blue or indigo. Every clickable element needs hover, focus-visible and active states. Invoke the `ui-ux-pro-max` skill before writing UI (Tasks 6 and 7).
  - Don't commit `.env*` files or secrets. Leave `prospector/`, logs and lead CSVs uncommitted (stage files by explicit path, never `git add -A`). Push only when the user says "push". The owner runs migrations.
  - Dev server port 3100. Never run `next build` while the dev server is running.
- **Commit messages** end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `$SCRATCH` means the session scratchpad directory.
- **Deviation from the spec (ruling R1):** the webhook signature is checked by `verifyStripeSignature` in `billing.ts`, using Stripe's documented `t=…,v1=…` HMAC-SHA256 scheme with a 300-second tolerance, instead of `stripe.webhooks.constructEvent`. It behaves the same and can be unit-tested without the SDK.

## Review Focus

1. **Webhook events arriving out of order or twice.** For example, `invoice.paid` before `checkout.session.completed`, or Stripe retrying an event. Expected: the final status is correct and the owner gets no duplicate emails. Owner emails go out only when the status actually changes (Task 3), duplicates are skipped by event id (Task 4), and `planStripeEvent` tests cover the out-of-order shapes (Task 1).
2. **A Tier 3 sign-up opening their portal before a price is set.** Their `monthly_rate` is already 5000 from sign-up. Expected: no checkout is possible while `billing_status` is null, so checkout is refused with 400 (Task 3, `createCheckoutForClient` rule plus the store test via a pure helper `checkoutAmountCents`, Task 1).
3. **Returning to the portal with `?paid=1` before the webhook lands.** Expected: the text says "processing", and there is no Finish payment button that could cause a double charge (Task 6).
4. **Events for an old or other subscription matched by slug metadata.** Expected: ignored when the client's stored `stripe_subscription_id` is different (Task 3 `pickBillingTarget`, a pure helper tested in Task 1).
5. **A canceled client paying again.** Expected: checkout is allowed again, reusing their Stripe customer id (Task 1 `checkoutParams` with `customerId` test, and the `hasActiveSubscription` test).

---

### Task 1: Pure billing rules (`src/lib/billing.ts`)

**Files:**
- Create: `src/lib/billing.ts`
- Test: `src/lib/billing.test.ts`

**Interfaces:**
- Consumes: nothing (node:crypto only).
- Produces:
  - `BILLING_STATUSES`, `type BillingStatus`, `isBillingStatus(v: unknown): v is BillingStatus`
  - `statusFromSubscription(s: string): BillingStatus | null`
  - `fixedTierAmountCents(tier: { id: string; monthlyRateCents: number } | undefined): number | null`
  - `checkoutAmountCents(c: { billing_status: string | null; monthly_rate: number | null }, tier: { id: string; monthlyRateCents: number } | undefined): number | null`
  - `parseMonthlyDollars(v: unknown): number | null`
  - `hasActiveSubscription(c: { billing_status: string | null; stripe_subscription_id: string | null }): boolean`
  - `checkoutParams(p: { slug: string; email: string; customerId?: string; productName: string; amountCents: number; portalUrl: string })`
  - `type BillingAction`, `planStripeEvent(event: { type: string; data?: { object?: unknown } }): BillingAction`
  - `pickBillingTarget<T extends { stripe_subscription_id: string | null }>(bySub: T | null, bySlug: T | null, subscriptionId: string): T | null`
  - `verifyStripeSignature(payload: string, header: string | null, secret: string, nowSec?: number, toleranceSec?: number): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/billing.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  isBillingStatus, statusFromSubscription, fixedTierAmountCents, checkoutAmountCents, parseMonthlyDollars,
  hasActiveSubscription, checkoutParams, planStripeEvent, pickBillingTarget, verifyStripeSignature,
} from "./billing.ts";

const t1 = { id: "tier-1", monthlyRateCents: 150_000 };
const t3 = { id: "tier-3", monthlyRateCents: 500_000 };

test("billing status guard", () => {
  assert.equal(isBillingStatus("past_due"), true);
  assert.equal(isBillingStatus("refunded"), false);
  assert.equal(isBillingStatus(null), false);
});

test("subscription status maps to billing status", () => {
  assert.equal(statusFromSubscription("active"), "paid");
  assert.equal(statusFromSubscription("trialing"), "paid");
  assert.equal(statusFromSubscription("past_due"), "past_due");
  assert.equal(statusFromSubscription("unpaid"), "past_due");
  assert.equal(statusFromSubscription("canceled"), "canceled");
  assert.equal(statusFromSubscription("incomplete"), null);
});

test("fixed tier price only for tier-1 and tier-2", () => {
  assert.equal(fixedTierAmountCents(t1), 150_000);
  assert.equal(fixedTierAmountCents({ id: "tier-2", monthlyRateCents: 300_000 }), 300_000);
  assert.equal(fixedTierAmountCents(t3), null);
  assert.equal(fixedTierAmountCents(undefined), null);
});

test("checkout amount: no billing status means no checkout (tier-3 before the proposal)", () => {
  assert.equal(checkoutAmountCents({ billing_status: null, monthly_rate: 5000 }, t3), null);
});

test("checkout amount prefers the saved monthly rate, then the fixed tier price", () => {
  assert.equal(checkoutAmountCents({ billing_status: "unpaid", monthly_rate: 1500 }, t1), 150_000);
  assert.equal(checkoutAmountCents({ billing_status: "unpaid", monthly_rate: 2200 }, t3), 220_000);
  assert.equal(checkoutAmountCents({ billing_status: "unpaid", monthly_rate: 0 }, t1), 150_000);
  assert.equal(checkoutAmountCents({ billing_status: "unpaid", monthly_rate: null }, undefined), null);
});

test("monthly dollars: whole numbers 100..50000, strings allowed", () => {
  assert.equal(parseMonthlyDollars(2500), 2500);
  assert.equal(parseMonthlyDollars(" 4000 "), 4000);
  assert.equal(parseMonthlyDollars(100), 100);
  assert.equal(parseMonthlyDollars(50_000), 50_000);
  for (const bad of [99, 50_001, 1500.5, "12abc", "", null, undefined, {}, -500, Number.NaN]) {
    assert.equal(parseMonthlyDollars(bad), null, String(bad));
  }
});

test("active subscription needs an id and paid/past_due", () => {
  assert.equal(hasActiveSubscription({ billing_status: "paid", stripe_subscription_id: "sub_1" }), true);
  assert.equal(hasActiveSubscription({ billing_status: "past_due", stripe_subscription_id: "sub_1" }), true);
  assert.equal(hasActiveSubscription({ billing_status: "canceled", stripe_subscription_id: "sub_1" }), false);
  assert.equal(hasActiveSubscription({ billing_status: "paid", stripe_subscription_id: null }), false);
});

test("checkout params: monthly subscription, promo codes, slug everywhere, portal URLs", () => {
  const p = checkoutParams({ slug: "acme", email: "a@acme.co", productName: "Jontri AI Lead Engine", amountCents: 150_000, portalUrl: "https://jontri.com/p/tok" });
  assert.equal(p.mode, "subscription");
  assert.equal(p.allow_promotion_codes, true);
  assert.equal(p.client_reference_id, "acme");
  assert.deepEqual(p.metadata, { slug: "acme" });
  assert.deepEqual(p.subscription_data, { metadata: { slug: "acme" } });
  assert.equal((p as { customer_email?: string }).customer_email, "a@acme.co");
  assert.equal("customer" in p, false);
  assert.equal(p.success_url, "https://jontri.com/p/tok?paid=1");
  assert.equal(p.cancel_url, "https://jontri.com/p/tok");
  assert.deepEqual(p.line_items, [
    { price_data: { currency: "usd", unit_amount: 150_000, recurring: { interval: "month" }, product_data: { name: "Jontri AI Lead Engine" } }, quantity: 1 },
  ]);
});

test("checkout params reuse an existing Stripe customer instead of the email", () => {
  const p = checkoutParams({ slug: "acme", email: "a@acme.co", customerId: "cus_9", productName: "X", amountCents: 100, portalUrl: "https://x/p/t" });
  assert.equal((p as { customer?: string }).customer, "cus_9");
  assert.equal("customer_email" in p, false);
});

const ev = (type: string, object: unknown) => ({ type, data: { object } });

test("plan: checkout completed", () => {
  assert.deepEqual(
    planStripeEvent(ev("checkout.session.completed", { mode: "subscription", client_reference_id: "acme", customer: "cus_1", subscription: "sub_1", amount_total: 75_000 })),
    { kind: "checkout-completed", slug: "acme", customerId: "cus_1", subscriptionId: "sub_1", amountCents: 75_000 },
  );
  // Expanded objects and metadata fallback
  assert.deepEqual(
    planStripeEvent(ev("checkout.session.completed", { mode: "subscription", metadata: { slug: "b" }, customer: { id: "cus_2" }, subscription: { id: "sub_2" } })),
    { kind: "checkout-completed", slug: "b", customerId: "cus_2", subscriptionId: "sub_2", amountCents: 0 },
  );
  assert.deepEqual(planStripeEvent(ev("checkout.session.completed", { mode: "payment", client_reference_id: "acme" })), { kind: "ignore" });
});

test("plan: invoices (new and old API shapes)", () => {
  const newShape = { parent: { subscription_details: { subscription: "sub_1", metadata: { slug: "acme" } } } };
  assert.deepEqual(planStripeEvent(ev("invoice.paid", newShape)), { kind: "status", status: "paid", subscriptionId: "sub_1", slug: "acme", notify: null });
  assert.deepEqual(
    planStripeEvent(ev("invoice.payment_failed", { subscription: "sub_1", subscription_details: { metadata: { slug: "acme" } } })),
    { kind: "status", status: "past_due", subscriptionId: "sub_1", slug: "acme", notify: "failed" },
  );
  assert.deepEqual(planStripeEvent(ev("invoice.paid", {})), { kind: "ignore" });
});

test("plan: subscription updated and deleted", () => {
  assert.deepEqual(
    planStripeEvent(ev("customer.subscription.updated", { id: "sub_1", status: "active", metadata: { slug: "acme" } })),
    { kind: "status", status: "paid", subscriptionId: "sub_1", slug: "acme", notify: null },
  );
  assert.deepEqual(
    planStripeEvent(ev("customer.subscription.updated", { id: "sub_1", status: "canceled", metadata: {} })),
    { kind: "status", status: "canceled", subscriptionId: "sub_1", slug: "", notify: "canceled" },
  );
  assert.deepEqual(planStripeEvent(ev("customer.subscription.updated", { id: "sub_1", status: "incomplete" })), { kind: "ignore" });
  assert.deepEqual(
    planStripeEvent(ev("customer.subscription.deleted", { id: "sub_1", metadata: { slug: "acme" } })),
    { kind: "status", status: "canceled", subscriptionId: "sub_1", slug: "acme", notify: "canceled" },
  );
  assert.deepEqual(planStripeEvent(ev("charge.refunded", {})), { kind: "ignore" });
  assert.deepEqual(planStripeEvent({ type: "invoice.paid" }), { kind: "ignore" });
});

test("pick target: subscription match wins; slug match only if no other subscription is stored", () => {
  const a = { slug: "a", stripe_subscription_id: "sub_1" };
  const fresh = { slug: "b", stripe_subscription_id: null };
  const other = { slug: "c", stripe_subscription_id: "sub_OLD" };
  assert.equal(pickBillingTarget(a, null, "sub_1"), a);
  assert.equal(pickBillingTarget(null, fresh, "sub_1"), fresh);
  assert.equal(pickBillingTarget(null, other, "sub_1"), null);
  assert.equal(pickBillingTarget(null, other, ""), other);
  assert.equal(pickBillingTarget(null, null, "sub_1"), null);
});

const secret = "whsec_test";
const sign = (payload: string, t: number, s = secret) => `t=${t},v1=${createHmac("sha256", s).update(`${t}.${payload}`).digest("hex")}`;

test("signature: valid header passes", () => {
  const body = '{"id":"evt_1"}';
  assert.equal(verifyStripeSignature(body, sign(body, 1000), secret, 1000), true);
  // Multiple v1 entries (secret rotation): any match passes
  assert.equal(verifyStripeSignature(body, `t=1000,v1=deadbeef,${sign(body, 1000).split(",")[1]}`, secret, 1000), true);
});

test("signature: wrong secret, tampered body, stale or missing header fail", () => {
  const body = '{"id":"evt_1"}';
  assert.equal(verifyStripeSignature(body, sign(body, 1000, "whsec_other"), secret, 1000), false);
  assert.equal(verifyStripeSignature(body + " ", sign(body, 1000), secret, 1000), false);
  assert.equal(verifyStripeSignature(body, sign(body, 1000), secret, 1000 + 301), false);
  assert.equal(verifyStripeSignature(body, null, secret, 1000), false);
  assert.equal(verifyStripeSignature(body, "garbage", secret, 1000), false);
  assert.equal(verifyStripeSignature(body, sign(body, 1000), "", 1000), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test src/lib/billing.test.ts`
Expected: FAIL with `Cannot find module` … `billing.ts`.

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/billing.ts
/** Stripe billing rules: statuses, checkout params, webhook event planning, signature check. Pure — node:crypto only. */
import { createHmac, timingSafeEqual } from "node:crypto";

export const BILLING_STATUSES = ["unpaid", "paid", "past_due", "canceled"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export function isBillingStatus(v: unknown): v is BillingStatus {
  return typeof v === "string" && (BILLING_STATUSES as readonly string[]).includes(v);
}

export function statusFromSubscription(s: string): BillingStatus | null {
  if (s === "active" || s === "trialing") return "paid";
  if (s === "past_due" || s === "unpaid") return "past_due";
  if (s === "canceled") return "canceled";
  return null;
}

type TierPrice = { id: string; monthlyRateCents: number };

export function fixedTierAmountCents(tier: TierPrice | undefined): number | null {
  return tier && (tier.id === "tier-1" || tier.id === "tier-2") ? tier.monthlyRateCents : null;
}

/** What checkout should charge monthly, or null when no price is set (custom clients before a payment link). */
export function checkoutAmountCents(c: { billing_status: string | null; monthly_rate: number | null }, tier: TierPrice | undefined): number | null {
  if (c.billing_status === null) return null;
  if (typeof c.monthly_rate === "number" && c.monthly_rate > 0) return Math.round(c.monthly_rate * 100);
  return fixedTierAmountCents(tier);
}

export function parseMonthlyDollars(v: unknown): number | null {
  const n = typeof v === "string" ? (v.trim() === "" ? Number.NaN : Number(v.trim())) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 100 && n <= 50_000 ? n : null;
}

export function hasActiveSubscription(c: { billing_status: string | null; stripe_subscription_id: string | null }): boolean {
  return Boolean(c.stripe_subscription_id) && (c.billing_status === "paid" || c.billing_status === "past_due");
}

export function checkoutParams(p: { slug: string; email: string; customerId?: string; productName: string; amountCents: number; portalUrl: string }) {
  return {
    mode: "subscription" as const,
    line_items: [
      { price_data: { currency: "usd", unit_amount: p.amountCents, recurring: { interval: "month" as const }, product_data: { name: p.productName } }, quantity: 1 },
    ],
    ...(p.customerId ? { customer: p.customerId } : { customer_email: p.email }),
    client_reference_id: p.slug,
    metadata: { slug: p.slug },
    subscription_data: { metadata: { slug: p.slug } },
    allow_promotion_codes: true,
    success_url: `${p.portalUrl}?paid=1`,
    cancel_url: p.portalUrl,
  };
}

export type BillingAction =
  | { kind: "checkout-completed"; slug: string; customerId: string; subscriptionId: string; amountCents: number }
  | { kind: "status"; status: BillingStatus; subscriptionId: string; slug: string; notify: "failed" | "canceled" | null }
  | { kind: "ignore" };

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const idOf = (v: unknown) => (typeof v === "string" ? v : str(o(v).id));
const IGNORE: BillingAction = { kind: "ignore" };

export function planStripeEvent(event: { type: string; data?: { object?: unknown } }): BillingAction {
  const obj = o(event.data?.object);
  switch (event.type) {
    case "checkout.session.completed": {
      const slug = str(obj.client_reference_id) || str(o(obj.metadata).slug);
      const subscriptionId = idOf(obj.subscription);
      if (obj.mode !== "subscription" || !slug || !subscriptionId) return IGNORE;
      return { kind: "checkout-completed", slug, customerId: idOf(obj.customer), subscriptionId, amountCents: typeof obj.amount_total === "number" ? obj.amount_total : 0 };
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      // Newer API versions nest the subscription under parent.subscription_details.
      const details = o(o(obj.parent).subscription_details);
      const subscriptionId = idOf(details.subscription) || idOf(obj.subscription);
      const slug = str(o(details.metadata).slug) || str(o(o(obj.subscription_details).metadata).slug);
      if (!subscriptionId && !slug) return IGNORE;
      return event.type === "invoice.paid"
        ? { kind: "status", status: "paid", subscriptionId, slug, notify: null }
        : { kind: "status", status: "past_due", subscriptionId, slug, notify: "failed" };
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const status = event.type === "customer.subscription.deleted" ? "canceled" : statusFromSubscription(str(obj.status));
      const subscriptionId = str(obj.id);
      if (!status || !subscriptionId) return IGNORE;
      return { kind: "status", status, subscriptionId, slug: str(o(obj.metadata).slug), notify: status === "canceled" ? "canceled" : null };
    }
    default:
      return IGNORE;
  }
}

/** The client an event belongs to. A slug match is ignored if that client is on a different subscription. */
export function pickBillingTarget<T extends { stripe_subscription_id: string | null }>(bySub: T | null, bySlug: T | null, subscriptionId: string): T | null {
  if (bySub) return bySub;
  if (!bySlug) return null;
  if (subscriptionId && bySlug.stripe_subscription_id && bySlug.stripe_subscription_id !== subscriptionId) return null;
  return bySlug;
}

/** Stripe-Signature check: HMAC-SHA256 of `${t}.${payload}` with the endpoint secret, any v1 entry, 5-minute tolerance. */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim());
  const t = Number(parts.find((p) => p.startsWith("t="))?.slice(2));
  const sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!Number.isFinite(t) || sigs.length === 0 || Math.abs(nowSec - t) > toleranceSec) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`, "utf8").digest("hex"));
  return sigs.some((s) => {
    const got = Buffer.from(s);
    return got.length === want.length && timingSafeEqual(got, want);
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test src/lib/billing.test.ts`
Expected: PASS, all 15 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/billing.ts src/lib/billing.test.ts
git commit -m "Billing rules: statuses, checkout params, webhook event plan, signature check"
```

---

### Task 2: Payment emails and dashboard billing label

**Files:**
- Modify: `src/lib/lifecycle-emails.ts` (append two functions)
- Modify: `src/lib/lifecycle-emails.test.ts` (import plus tests)
- Modify: `src/lib/dashboard-client.ts` (`has_subscription`, `billingLabel`)
- Modify: `src/lib/dashboard-client.test.ts`

**Interfaces:**
- Produces:
  - `ownerPaymentEmail(p: { kind: "paid" | "failed" | "canceled"; business: string; amountCents?: number; dashboardUrl: string }): { subject: string; html: string }`
  - `clientPaymentLinkEmail(p: { contactName: string; business: string; monthlyDollars: number; payUrl: string }): { subject: string; html: string }`
  - `formatUsd(cents: number): string` (exported from lifecycle-emails, for example `"$1,500"`, `"$12.50"`)
  - `DashboardClient.has_subscription: boolean`
  - `billingLabel(status: string | null): string | null`

- [ ] **Step 1: Write the failing tests.** Add `ownerPaymentEmail, clientPaymentLinkEmail, formatUsd,` to the import list in `lifecycle-emails.test.ts`, then append:

```ts
test("formatUsd: whole dollars without cents, commas", () => {
  assert.equal(formatUsd(75_000), "$750");
  assert.equal(formatUsd(150_000), "$1,500");
  assert.equal(formatUsd(1250), "$12.50");
});

test("owner payment emails: paid shows the amount; failed and canceled say so; all escaped", () => {
  const paid = ownerPaymentEmail({ kind: "paid", business: "Acme <HVAC>", amountCents: 75_000, dashboardUrl: "https://jontri.com/dashboard" });
  assert.match(paid.subject, /Acme <HVAC> paid \$750/);
  assert.match(paid.html, /Acme &lt;HVAC&gt;/);
  assert.doesNotMatch(paid.html, /<HVAC>/);
  assert.match(paid.html, /https:\/\/jontri.com\/dashboard/);
  assert.match(ownerPaymentEmail({ kind: "failed", business: "Acme", dashboardUrl: "x" }).subject, /Payment failed: Acme/);
  assert.match(ownerPaymentEmail({ kind: "canceled", business: "Acme", dashboardUrl: "x" }).subject, /Acme canceled/);
  assert.doesNotMatch(ownerPaymentEmail({ kind: "paid", business: "A\r\nBcc: x", dashboardUrl: "x" }).subject, /[\r\n]/);
});

test("client payment link email: price, pay link to the portal, escaped name", () => {
  const e = clientPaymentLinkEmail({ contactName: "Dana <b>", business: "Acme", monthlyDollars: 4000, payUrl: "https://jontri.com/p/tok?pay=1" });
  assert.match(e.subject, /\$4,000\/mo/);
  assert.match(e.html, /href="https:\/\/jontri.com\/p\/tok\?pay=1"/);
  assert.match(e.html, /Dana &lt;b&gt;/);
  assert.match(e.html, /Pay now/);
});
```

In `dashboard-client.test.ts`, add `billingLabel` to the import from `./dashboard-client.ts` and append:

```ts
test("has_subscription reflects a stored Stripe subscription id", () => {
  assert.equal(toDashboardClient(row).has_subscription, false);
  assert.equal(toDashboardClient({ ...row, stripe_subscription_id: "sub_1" }).has_subscription, true);
});

test("billing labels", () => {
  assert.equal(billingLabel("unpaid"), "Unpaid");
  assert.equal(billingLabel("paid"), "Paid");
  assert.equal(billingLabel("past_due"), "Past due");
  assert.equal(billingLabel("canceled"), "Canceled");
  assert.equal(billingLabel(null), null);
  assert.equal(billingLabel("weird"), null);
});
```

(`row` and `toDashboardClient` are already defined and imported at the top of `dashboard-client.test.ts`. Check the existing import line and extend it.)

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/lib/lifecycle-emails.test.ts src/lib/dashboard-client.test.ts`
Expected: FAIL. `ownerPaymentEmail` / `formatUsd` / `billingLabel` aren't exported, or `has_subscription` is `undefined`.

- [ ] **Step 3: Implement.** Append to `src/lib/lifecycle-emails.ts`:

```ts
export function formatUsd(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function ownerPaymentEmail(p: { kind: "paid" | "failed" | "canceled"; business: string; amountCents?: number; dashboardUrl: string }) {
  const amount = typeof p.amountCents === "number" && p.amountCents > 0 ? formatUsd(p.amountCents) : "";
  const copy = {
    paid: {
      subject: `💰 ${p.business} paid${amount ? ` ${amount}` : ""}`,
      title: `${esc(p.business)} paid${amount ? ` ${amount}` : ""}`,
      body: "<p>Their subscription is active. They're marked Paid in your dashboard.</p>",
    },
    failed: {
      subject: `⚠️ Payment failed: ${p.business}`,
      title: `Payment failed: ${esc(p.business)}`,
      body: "<p>Stripe will retry the card and email them. They're marked Past due until it goes through.</p>",
    },
    canceled: {
      subject: `${p.business} canceled their plan`,
      title: `${esc(p.business)} canceled`,
      body: "<p>Their subscription has ended. Their services are still running. Pause them in the dashboard if you want to.</p>",
    },
  }[p.kind];
  return { subject: subj(copy.subject), html: shell(copy.title, `${copy.body}\n${button(p.dashboardUrl, "Open the dashboard")}`) };
}

export function clientPaymentLinkEmail(p: { contactName: string; business: string; monthlyDollars: number; payUrl: string }) {
  const price = formatUsd(p.monthlyDollars * 100);
  return {
    subject: subj(`Your Jontri plan is ready: ${price}/mo`),
    html: shell(
      "Your plan is ready",
      `<p>Hi ${esc(p.contactName || "there")},</p>
<p>Your Jontri plan for ${esc(p.business)} is ready at <strong>${price}/month</strong>. Pay securely through Stripe to get started. You can manage or cancel your plan any time from your portal.</p>
${button(p.payUrl, "Pay now")}`,
    ),
  };
}
```

In `src/lib/dashboard-client.ts`:
- Add `has_subscription: boolean;` to `DashboardClient` after `billing_status`.
- Add `has_subscription: typeof row.stripe_subscription_id === "string" && row.stripe_subscription_id !== "",` to the object returned by `toDashboardClient`, after `billing_status`.
- Append:

```ts
const BILLING_LABELS: Record<string, string> = { unpaid: "Unpaid", paid: "Paid", past_due: "Past due", canceled: "Canceled" };

export function billingLabel(status: string | null): string | null {
  return status ? BILLING_LABELS[status] || null : null;
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/lib/lifecycle-emails.test.ts src/lib/dashboard-client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/lifecycle-emails.ts src/lib/lifecycle-emails.test.ts src/lib/dashboard-client.ts src/lib/dashboard-client.test.ts
git commit -m "Payment emails and dashboard billing label"
```

---

### Task 3: Migration, Stripe client, billing store

**Files:**
- Create: `supabase/migrations/20261129_stripe_billing.sql`
- Create: `src/lib/stripe.ts`
- Create: `src/lib/billing-store.ts`
- Modify: `package.json` / `package-lock.json` (via `npm install stripe`)

**Interfaces:**
- Consumes (Task 1): `checkoutParams`, `checkoutAmountCents`, `hasActiveSubscription`, `pickBillingTarget`, `type BillingAction`.
- Consumes (Task 2): `ownerPaymentEmail`.
- Consumes (existing): `getTier(id)` from `@/lib/tiers`, `getSupabaseAdmin()`, `sendMail()`.
- Produces:
  - `getStripe(): Stripe | null`
  - `BILLING_COLUMNS: string`, `interface BillingClient`
  - `createCheckoutForClient(c: BillingClient, portalUrl: string): Promise<{ url: string } | { error: string; status: number }>`
  - `createBillingPortal(c: BillingClient, returnUrl: string): Promise<{ url: string } | { error: string; status: number }>`
  - `applyBillingAction(a: BillingAction, origin: string): Promise<void>` (throws on a database error)
  - `alreadyProcessed(eventId: string): Promise<boolean>` (throws on a database error)
  - `markProcessed(eventId: string, type: string): Promise<void>`

This task is I/O glue. Its rules are already tested in Task 1, and it's exercised end-to-end in Task 8. The gate here is a type-check plus lint.

- [ ] **Step 1: Check existing `billing_status` values.** Use the Supabase MCP `execute_sql` (read-only) on project `vamujghcsxtjxgtmufte`:
  `select billing_status, count(*) from public.clients group by 1;`
  Expected: only null and/or `unpaid`. If other values exist, the migration's cleanup `update` sets them to null. Note them in the ledger.

- [ ] **Step 2: Write the migration** to `supabase/migrations/20261129_stripe_billing.sql`:

```sql
-- Stripe billing (Build 1). Run once in the Supabase SQL Editor.
-- stripe_customer_id and stripe_subscription_id already exist (client lifecycle migration).

alter table public.clients add column if not exists paid_at timestamptz;

update public.clients
set billing_status = null
where billing_status is not null and billing_status not in ('unpaid', 'paid', 'past_due', 'canceled');

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_billing_status_check') then
    alter table public.clients add constraint clients_billing_status_check
      check (billing_status is null or billing_status in ('unpaid', 'paid', 'past_due', 'canceled'));
  end if;
end $$;

create index if not exists clients_stripe_subscription_id_idx on public.clients (stripe_subscription_id);

-- Webhook idempotency: one row per processed Stripe event. Service role only (RLS on, no policies).
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
```

  Also copy it to `C:\Users\vince\OneDrive\Desktop\Jontri Stripe billing SQL.sql` for the owner.

- [ ] **Step 3: Install the SDK**

Run: `npm install stripe`
Expected: `added 1 package` (or similar), and `"stripe": "^…"` appears in `package.json` dependencies.

- [ ] **Step 4: Write `src/lib/stripe.ts`**

```ts
import Stripe from "stripe";

let client: Stripe | null = null;

/** Server-only Stripe client, or null when STRIPE_SECRET_KEY isn't set (online payment off). */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!client) client = new Stripe(key, { maxNetworkRetries: 1, timeout: 20_000 });
  return client;
}
```

- [ ] **Step 5: Write `src/lib/billing-store.ts`**

```ts
import type Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getStripe } from "@/lib/stripe";
import { getTier } from "@/lib/tiers";
import { sendMail } from "@/lib/mailer";
import { checkoutParams, checkoutAmountCents, hasActiveSubscription, pickBillingTarget, type BillingAction } from "@/lib/billing";
import { ownerPaymentEmail } from "@/lib/lifecycle-emails";

export const BILLING_COLUMNS = "slug, name, contact_email, tier_id, monthly_rate, billing_status, stripe_customer_id, stripe_subscription_id";

export interface BillingClient {
  slug: string;
  name: string;
  contact_email: string | null;
  tier_id: string | null;
  monthly_rate: number | null;
  billing_status: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

type UrlResult = { url: string } | { error: string; status: number };
const NOT_SET_UP: UrlResult = { error: "Online payment isn't set up yet. We'll email you a payment link.", status: 503 };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function createCheckoutForClient(c: BillingClient, portalUrl: string): Promise<UrlResult> {
  const stripe = getStripe();
  if (!stripe) return NOT_SET_UP;
  if (hasActiveSubscription(c)) return { error: "Your plan is already active.", status: 409 };
  const tier = c.tier_id ? getTier(c.tier_id) : undefined;
  const amountCents = checkoutAmountCents(c, tier);
  if (!amountCents) return { error: "Your plan's price isn't set yet. We'll email you when it's ready.", status: 400 };
  if (!c.contact_email && !c.stripe_customer_id) return { error: "We don't have an email for your account. Reply to any Jontri email and we'll fix it.", status: 400 };
  try {
    const params = checkoutParams({
      slug: c.slug,
      email: c.contact_email || "",
      customerId: c.stripe_customer_id || undefined,
      productName: tier ? `Jontri ${tier.name}` : `Jontri plan for ${c.name}`,
      amountCents,
      portalUrl,
    }) as Stripe.Checkout.SessionCreateParams;
    const session = await stripe.checkout.sessions.create(params);
    return session.url ? { url: session.url } : { error: "Couldn't start checkout. Please try again.", status: 502 };
  } catch (e) {
    console.error(`checkout for ${c.slug} failed:`, errMsg(e));
    return { error: "Couldn't start checkout. Please try again.", status: 502 };
  }
}

export async function createBillingPortal(c: BillingClient, returnUrl: string): Promise<UrlResult> {
  const stripe = getStripe();
  if (!stripe) return NOT_SET_UP;
  if (!c.stripe_customer_id) return { error: "There's no billing account yet. Finish your payment first.", status: 400 };
  try {
    const session = await stripe.billingPortal.sessions.create({ customer: c.stripe_customer_id, return_url: returnUrl });
    return { url: session.url };
  } catch (e) {
    console.error(`billing portal for ${c.slug} failed:`, errMsg(e));
    return { error: "Couldn't open billing. Please try again.", status: 502 };
  }
}

type Target = { slug: string; name: string; billing_status: string | null; stripe_subscription_id: string | null };
const TARGET_COLUMNS = "slug, name, billing_status, stripe_subscription_id";

async function findTarget(subscriptionId: string, slug: string): Promise<Target | null> {
  const sb = getSupabaseAdmin();
  let bySub: Target | null = null;
  if (subscriptionId) {
    const { data, error } = await sb.from("clients").select(TARGET_COLUMNS).eq("stripe_subscription_id", subscriptionId).maybeSingle();
    if (error) throw new Error(error.message);
    bySub = data as Target | null;
  }
  let bySlug: Target | null = null;
  if (!bySub && slug) {
    const { data, error } = await sb.from("clients").select(TARGET_COLUMNS).eq("slug", slug).maybeSingle();
    if (error) throw new Error(error.message);
    bySlug = data as Target | null;
  }
  return pickBillingTarget(bySub, bySlug, subscriptionId);
}

/** Apply a planned webhook action. Owner emails only when the status actually changes. Throws on database errors so Stripe retries. */
export async function applyBillingAction(a: BillingAction, origin: string): Promise<void> {
  if (a.kind === "ignore") return;
  const sb = getSupabaseAdmin();
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const dashboardUrl = `${origin}/dashboard`;

  if (a.kind === "checkout-completed") {
    const { data, error } = await sb
      .from("clients")
      .update({ billing_status: "paid", stripe_subscription_id: a.subscriptionId, paid_at: new Date().toISOString(), ...(a.customerId ? { stripe_customer_id: a.customerId } : {}) })
      .eq("slug", a.slug)
      .select("name")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) console.warn(`stripe: checkout completed for unknown client ${a.slug}`);
    else if (owner) await sendMail({ to: owner, ...ownerPaymentEmail({ kind: "paid", business: data.name, amountCents: a.amountCents, dashboardUrl }) });
    return;
  }

  const target = await findTarget(a.subscriptionId, a.slug);
  if (!target || target.billing_status === a.status) return;
  const patch: Record<string, unknown> = { billing_status: a.status };
  if (a.subscriptionId && !target.stripe_subscription_id) patch.stripe_subscription_id = a.subscriptionId;
  const { error } = await sb.from("clients").update(patch).eq("slug", target.slug);
  if (error) throw new Error(error.message);
  if (a.notify && owner) await sendMail({ to: owner, ...ownerPaymentEmail({ kind: a.notify, business: target.name, dashboardUrl }) });
}

export async function alreadyProcessed(eventId: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("stripe_events").select("id").eq("id", eventId).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export async function markProcessed(eventId: string, type: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("stripe_events").upsert({ id: eventId, type: type.slice(0, 100) });
  if (error) console.error(`stripe: couldn't record event ${eventId}:`, error.message);
}
```

- [ ] **Step 6: Type-check and lint**

Run: `npx tsc --noEmit -p . 2>&1 | tail -20` then `npx eslint src/lib/stripe.ts src/lib/billing-store.ts`
Expected: no errors in the new files. If the `as Stripe.Checkout.SessionCreateParams` cast is rejected because the types don't overlap, change it to `as unknown as Stripe.Checkout.SessionCreateParams` and ledger the reason.

- [ ] **Step 7: Run the whole suite and commit**

Run: `npm test 2>&1 | tail -5`
Expected: all pass (the previous 108 plus the Task 1–2 additions).

```bash
git add supabase/migrations/20261129_stripe_billing.sql src/lib/stripe.ts src/lib/billing-store.ts package.json package-lock.json
git commit -m "Stripe client, billing store and billing migration"
```

---

### Task 4: Stripe webhook route

**Files:**
- Create: `src/app/api/stripe/webhook/route.ts`

**Interfaces:**
- Consumes: `verifyStripeSignature`, `planStripeEvent` (Task 1); `applyBillingAction`, `alreadyProcessed`, `markProcessed` (Task 3).
- Produces: `POST /api/stripe/webhook`. Returns 503 with no secret, 400 for a bad signature or JSON, 200 `{received:true}` (with `duplicate:true` when already processed), and 500 on a database error.

- [ ] **Step 1: Write the route**

```ts
import { NextRequest, NextResponse } from "next/server";
import { verifyStripeSignature, planStripeEvent } from "@/lib/billing";
import { applyBillingAction, alreadyProcessed, markProcessed } from "@/lib/billing-store";

export const dynamic = "force-dynamic";

// Stripe calls this for billing events. Signed with STRIPE_WEBHOOK_SECRET; processed once per event id.
export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook isn't configured." }, { status: 503 });

  const body = await request.text();
  if (!verifyStripeSignature(body, request.headers.get("stripe-signature"), secret)) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  let event: { id?: unknown; type?: unknown; data?: { object?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Bad payload" }, { status: 400 });
  }
  if (typeof event.id !== "string" || typeof event.type !== "string") {
    return NextResponse.json({ error: "Bad payload" }, { status: 400 });
  }

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  try {
    if (await alreadyProcessed(event.id)) return NextResponse.json({ received: true, duplicate: true });
    await applyBillingAction(planStripeEvent({ type: event.type, data: event.data }), origin);
    await markProcessed(event.id, event.type);
  } catch (e) {
    console.error(`stripe webhook ${event.type} ${event.id} failed:`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
```

- [ ] **Step 2: Verify the 503 and 400 paths against the dev server.** Start it with `npm run dev -- -p 3100` in the background, unless it's already running on 3100.
  - With `STRIPE_WEBHOOK_SECRET` unset locally:
    `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3100/api/stripe/webhook -d '{}'`
    Expected: `503`
  - Then set `STRIPE_WEBHOOK_SECRET=whsec_localtest` in `.env.local` (never committed), restart the dev server, and repeat with header `stripe-signature: t=1,v1=00`.
    Expected: `400`
  - Then send a correctly signed payload for an ignored type. Write the helper script to the scratchpad, not the repo:
    ```bash
    node -e "const c=require('crypto');const b=JSON.stringify({id:'evt_local_1',type:'charge.refunded',data:{object:{}}});const t=Math.floor(Date.now()/1000);const s=c.createHmac('sha256','whsec_localtest').update(t+'.'+b).digest('hex');require('fs').writeFileSync(process.argv[1],b);console.log('t='+t+',v1='+s)" "$SCRATCH/evt.json"
    ```
    Then `curl -s -X POST http://localhost:3100/api/stripe/webhook -H "stripe-signature: <printed>" --data-binary @"$SCRATCH/evt.json"`.
    Expected: `{"received":true}` once the migration has run (the `stripe_events` table exists), or a 500 with "Processing failed" plus a logged `relation "public.stripe_events" does not exist` before it has. Either outcome proves the signature path; record which one in the ledger.

- [ ] **Step 3: Lint and commit**

Run: `npx eslint src/app/api/stripe/webhook/route.ts`
Expected: clean.

```bash
git add src/app/api/stripe/webhook/route.ts
git commit -m "Stripe webhook: signed, idempotent billing status updates"
```

---

### Task 5: Checkout at sign-up and portal billing endpoints

**Files:**
- Create: `src/app/api/portal/[token]/checkout/route.ts`
- Create: `src/app/api/portal/[token]/billing-portal/route.ts`
- Modify: `src/app/api/onboarding/route.ts` (import, plus a checkout block before the final `return`)
- Modify: `src/components/ui/OnboardingForm.tsx` (redirect to `checkoutUrl`)

**Interfaces:**
- Consumes: `createCheckoutForClient`, `createBillingPortal`, `BILLING_COLUMNS`, `BillingClient` (Task 3); `isPortalTokenFormat`, `portalUrl` (existing `@/lib/lifecycle`); `rateLimit`.
- Produces:
  - `POST /api/portal/{token}/checkout` → `{ url }`, or `{ error }` with status 400/404/409/429/502/503
  - `POST /api/portal/{token}/billing-portal` → `{ url }`, or `{ error }`
  - The onboarding response gains an optional `checkoutUrl: string`

- [ ] **Step 1: Write the portal checkout route**

```ts
// src/app/api/portal/[token]/checkout/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat, portalUrl } from "@/lib/lifecycle";
import { BILLING_COLUMNS, createCheckoutForClient, type BillingClient } from "@/lib/billing-store";

// POST /api/portal/<token>/checkout — start (or restart) Stripe Checkout for this client.
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: client } = await getSupabaseAdmin().from("clients").select(BILLING_COLUMNS).eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await createCheckoutForClient(client as BillingClient, portalUrl(origin, token));
  return "url" in r ? NextResponse.json({ url: r.url }) : NextResponse.json({ error: r.error }, { status: r.status });
}
```

- [ ] **Step 2: Write the billing-portal route.** It's the same file shape as Step 1, with these differences:
  - the import is `createBillingPortal`
  - the comment reads `// POST /api/portal/<token>/billing-portal — open Stripe's billing page (card, invoices, cancel).`
  - the call is `const r = await createBillingPortal(client as BillingClient, portalUrl(origin, token));`

  Write it out in full in `src/app/api/portal/[token]/billing-portal/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat, portalUrl } from "@/lib/lifecycle";
import { BILLING_COLUMNS, createBillingPortal, type BillingClient } from "@/lib/billing-store";

// POST /api/portal/<token>/billing-portal — open Stripe's billing page (card, invoices, cancel).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: client } = await getSupabaseAdmin().from("clients").select(BILLING_COLUMNS).eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await createBillingPortal(client as BillingClient, portalUrl(origin, token));
  return "url" in r ? NextResponse.json({ url: r.url }) : NextResponse.json({ error: r.error }, { status: r.status });
}
```

- [ ] **Step 3: Onboarding returns `checkoutUrl`.** In `src/app/api/onboarding/route.ts`:
  - Add `import { createCheckoutForClient } from "@/lib/billing-store";`
  - Replace the final `return NextResponse.json({ portalUrl: link, stage });` with:

```ts
  // Tier 1/2: send them straight to Stripe Checkout. Any failure just leaves them Unpaid with a Finish payment button.
  let checkoutUrl: string | undefined;
  if (!isCustom) {
    const r = await createCheckoutForClient(
      {
        slug, name: d.businessName, contact_email: d.email, tier_id: tier ? tier.id : null,
        monthly_rate: tier ? Math.round(tier.monthlyRateCents / 100) : 0, billing_status: "unpaid",
        stripe_customer_id: null, stripe_subscription_id: null,
      },
      link,
    );
    if ("url" in r) checkoutUrl = r.url;
    else if (r.status !== 503) console.error(`onboarding: checkout for ${slug} not created: ${r.error}`);
  }

  return NextResponse.json({ portalUrl: link, stage, ...(checkoutUrl ? { checkoutUrl } : {}) });
```

- [ ] **Step 4: The form redirects to Checkout.** In `src/components/ui/OnboardingForm.tsx`:
  - Change the `done` state type to `useState<{ portalUrl: string; stage: string; checkoutUrl?: string } | null>(null)`.
  - In `submit`, declare `let redirecting = false;` just before `setSubmitting(true);`.
  - Replace `setDone(data);` with:

```ts
      if (typeof data.checkoutUrl === "string" && data.checkoutUrl.startsWith("https://")) {
        redirecting = true;
        window.location.assign(data.checkoutUrl);
        return;
      }
      setDone(data);
```

  - Replace `setSubmitting(false);` in the `finally` with `if (!redirecting) setSubmitting(false);`. This keeps the button disabled while the browser leaves the page.

- [ ] **Step 5: Verify the no-Stripe path locally** (keep `STRIPE_SECRET_KEY` unset in `.env.local` for this step):
  - Find a portal token: run `select portal_token from public.clients where billing_status = 'unpaid' limit 1;` via the MCP `execute_sql`. If there isn't one, use any token.
  - `curl -s -X POST http://localhost:3100/api/portal/<token>/checkout`
    Expected: `{"error":"Online payment isn't set up yet. We'll email you a payment link."}` with status 503.
  - `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3100/api/portal/not-a-token/checkout`
    Expected: `404`

- [ ] **Step 6: Lint, test, commit**

Run: `npx eslint src/app/api/portal src/app/api/onboarding src/components/ui/OnboardingForm.tsx && npm test 2>&1 | tail -3`
Expected: lint clean, all tests pass.

```bash
git add "src/app/api/portal/[token]/checkout/route.ts" "src/app/api/portal/[token]/billing-portal/route.ts" src/app/api/onboarding/route.ts src/components/ui/OnboardingForm.tsx
git commit -m "Checkout at sign-up; portal checkout and billing-portal endpoints"
```

---

### Task 6: Portal billing card

**Files:**
- Create: `src/app/p/[token]/BillingCard.tsx`
- Modify: `src/app/p/[token]/page.tsx` (`searchParams`, select columns, `billing` prop)
- Modify: `src/app/p/[token]/PortalView.tsx` (`billing` prop, render after the Timeline section)

**Interfaces:**
- Consumes: `POST /api/portal/{token}/checkout` and `/billing-portal` (Task 5); `isBillingStatus`, `type BillingStatus` (Task 1; the page imports the value, the card imports the type only); `panelCls`, `primaryBtn`, `ghostBtn` from `@/components/site/ui`.
- Produces: `BillingCard` props `{ token: string; status: BillingStatus | null; hasCustomer: boolean; monthlyRate: number | null; justPaid: boolean; autoPay: boolean }`. `PortalView` gains a `billing: Omit<BillingCardProps, "token">` prop.

- [ ] **Step 1: Invoke the `ui-ux-pro-max` skill** (required by CLAUDE.md before frontend code). Reuse the existing portal look (`panelCls`, `primaryBtn`, `ghostBtn`) rather than new styles.

- [ ] **Step 2: Write `BillingCard.tsx`**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { LuCreditCard, LuCheck } from "react-icons/lu";
import { panelCls, primaryBtn, ghostBtn } from "@/components/site/ui";
import type { BillingStatus } from "@/lib/billing";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export interface BillingCardProps {
  token: string;
  status: BillingStatus | null;
  hasCustomer: boolean;
  monthlyRate: number | null;
  justPaid: boolean;
  autoPay: boolean;
}

/** Ask our API for a Stripe URL and go there. Returns an error message, or "" once the browser is leaving. */
async function openStripe(token: string, kind: "checkout" | "billing-portal"): Promise<string> {
  try {
    const res = await fetch(`/api/portal/${encodeURIComponent(token)}/${kind}`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.url === "string") {
      window.location.assign(data.url);
      return "";
    }
    return typeof data.error === "string" ? data.error : "Something went wrong. Please try again.";
  } catch {
    return "Couldn't reach us. Check your connection and try again.";
  }
}

export function BillingCard(p: BillingCardProps) {
  const willAutoPay = p.autoPay && p.status === "unpaid" && !p.justPaid;
  const [busy, setBusy] = useState(willAutoPay);
  const [error, setError] = useState("");
  const started = useRef(false);

  // Payment-link emails land on ?pay=1: go straight to checkout.
  useEffect(() => {
    if (!willAutoPay || started.current) return;
    started.current = true;
    openStripe(p.token, "checkout").then((err) => {
      if (err) {
        setError(err);
        setBusy(false);
      }
    });
  }, [willAutoPay, p.token]);

  if (!p.status) return null;

  async function go(kind: "checkout" | "billing-portal") {
    setBusy(true);
    setError("");
    const err = await openStripe(p.token, kind);
    if (err) {
      setError(err);
      setBusy(false);
    }
  }

  const price = p.monthlyRate ? `$${p.monthlyRate.toLocaleString("en-US")}/month` : "";
  // Back from Stripe before the webhook landed: never offer a second payment.
  const processing = p.justPaid && p.status === "unpaid";

  let title = "";
  let text = "";
  let action: { label: string; kind: "checkout" | "billing-portal"; primary: boolean } | null = null;
  if (processing) {
    title = "Thanks! Your payment is processing";
    text = "This usually takes under a minute. Refresh the page to see it confirmed.";
  } else if (p.status === "unpaid") {
    title = "Finish setting up your payment";
    text = `${price ? `${price}. ` : ""}Secure checkout by Stripe. Cancel any time.`;
    action = { label: "Finish payment", kind: "checkout", primary: true };
  } else if (p.status === "paid") {
    title = "Billing active";
    text = price ? `${price}. Update your card, download invoices or cancel any time.` : "Update your card, download invoices or cancel any time.";
    if (p.hasCustomer) action = { label: "Manage billing", kind: "billing-portal", primary: false };
  } else if (p.status === "past_due") {
    title = "Your last payment didn't go through";
    text = "Update your card to keep your services running.";
    if (p.hasCustomer) action = { label: "Update payment", kind: "billing-portal", primary: true };
  } else {
    title = "Your plan is canceled";
    text = "Reply to any Jontri email to restart.";
  }

  return (
    <section aria-labelledby="billing-h" className={`${panelCls} p-5 sm:p-6`}>
      {p.justPaid && p.status === "paid" && (
        <p role="status" className="mb-4 inline-flex items-center gap-2 rounded-full bg-accent/15 px-3 py-1 text-sm font-semibold text-accent">
          <LuCheck size={16} aria-hidden /> Payment received
        </p>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent" aria-hidden>
            {p.status === "paid" ? <LuCheck size={20} /> : <LuCreditCard size={20} />}
          </span>
          <div>
            <h2 id="billing-h" className="text-lg font-bold text-text-primary">{title}</h2>
            <p className="text-sm text-text-secondary mt-0.5" role={processing ? "status" : undefined}>{text}</p>
          </div>
        </div>
        {action && (
          <button type="button" onClick={() => go(action.kind)} disabled={busy} className={`${action.primary ? primaryBtn : ghostBtn} ${focusRing} sm:flex-shrink-0`}>
            {busy ? "Opening Stripe…" : action.label}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </section>
  );
}
```

- [ ] **Step 3: Wire up `page.tsx`.** In `src/app/p/[token]/page.tsx`:
  - Add `import { isBillingStatus } from "@/lib/billing";`
  - Change the signature to `export default async function PortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {` and add `const sp = await searchParams;` after `const { token } = await params;`.
  - Change the select to `.select("slug, name, industry, services, stage, checklist, billing_status, stripe_customer_id, monthly_rate")`.
  - Add this prop to `<PortalView …>`:

```tsx
      billing={{
        status: isBillingStatus(client.billing_status) ? client.billing_status : null,
        hasCustomer: Boolean(client.stripe_customer_id),
        monthlyRate: typeof client.monthly_rate === "number" && client.monthly_rate > 0 ? client.monthly_rate : null,
        justPaid: sp.paid === "1",
        autoPay: sp.pay === "1",
      }}
```

- [ ] **Step 4: Render it in `PortalView.tsx`.**
  - Add `import { BillingCard, type BillingCardProps } from "./BillingCard";`
  - Add `billing: Omit<BillingCardProps, "token">;` to `Props`.
  - Directly after the closing `</section>` of the Timeline section (the one with `aria-label="Progress"`), add `<BillingCard token={p.token} {...p.billing} />`.

- [ ] **Step 5: Screenshot check (two rounds, per CLAUDE.md).**
  - Using the MCP `execute_sql`, pick a test client: `select portal_token, billing_status from public.clients order by created_at desc limit 5;`
  - To see each state, temporarily set a test client's `billing_status` with `update public.clients set billing_status='unpaid' where slug='<test-slug>';`. Only do this on the owner's existing test rows (for example a slug containing "test"). If there isn't one, ask the owner before touching a real client.
  - Screenshot `http://localhost:3100/p/<token>` with `node screenshot.mjs http://localhost:3100/p/<token> billing` (use the screenshot script in the workspace root), at desktop and 375px wide.
  - Check: the card sits under the timeline, there's no horizontal scroll, and the button is at least 44px tall.
  - Repeat with `?paid=1`, which should show "processing" and no button.
  - Fix anything off and re-screenshot. Restore the test row's original `billing_status` afterwards.

- [ ] **Step 6: Lint, test, commit**

Run: `npx eslint "src/app/p/[token]" && npm test 2>&1 | tail -3`
Expected: clean and passing.

```bash
git add "src/app/p/[token]/BillingCard.tsx" "src/app/p/[token]/page.tsx" "src/app/p/[token]/PortalView.tsx"
git commit -m "Portal billing card: finish payment, manage billing, processing state"
```

---

### Task 7: Admin payment link and dashboard billing badges

**Files:**
- Create: `src/app/api/clients/[slug]/payment-link/route.ts`
- Create: `src/app/dashboard/_components/clients/BillingControls.tsx`
- Modify: `src/app/dashboard/_components/clients/ClientDetail.tsx` (render `BillingControls` on the work tab)
- Modify: `src/app/dashboard/_components/clients/ClientList.tsx` (billing chip)

**Interfaces:**
- Consumes: `parseMonthlyDollars`, `hasActiveSubscription` (Task 1); `clientPaymentLinkEmail` (Task 2); `billingLabel`, `DashboardClient.has_subscription` (Task 2); `portalUrl` (existing); `sendMail`.
- Produces: `POST /api/clients/{slug}/payment-link` with body `{ monthlyRate }`.
  - 200 `{ sent: true }`
  - 502 `{ error }` when it saved but the email failed
  - 400 bad price or no email; 404; 409 already active
  - 401 without the owner session (middleware)

- [ ] **Step 1: Write the route**

```ts
// src/app/api/clients/[slug]/payment-link/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { parseMonthlyDollars, hasActiveSubscription } from "@/lib/billing";
import { clientPaymentLinkEmail } from "@/lib/lifecycle-emails";

// POST /api/clients/<slug>/payment-link — owner sets a monthly price and emails the client a Pay now link (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const body = await request.json().catch(() => null);
  const monthly = parseMonthlyDollars(body?.monthlyRate);
  if (!monthly) return NextResponse.json({ error: "Enter a monthly price between $100 and $50,000 (whole dollars)." }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb
    .from("clients")
    .select("slug, name, contact_name, contact_email, tier_id, portal_token, billing_status, stripe_subscription_id")
    .eq("slug", slug)
    .maybeSingle();
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });
  if (hasActiveSubscription(client)) return NextResponse.json({ error: "This client already has an active plan. Change it in Stripe." }, { status: 409 });
  if (!client.contact_email) return NextResponse.json({ error: "This client has no email address." }, { status: 400 });

  const { error } = await sb
    .from("clients")
    .update({ monthly_rate: monthly, billing_status: "unpaid", ...(client.tier_id ? {} : { billing_type: "a-la-carte" }) })
    .eq("slug", slug);
  if (error) return NextResponse.json({ error: `Couldn't save the price: ${error.message}` }, { status: 500 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const sent = await sendMail({
    to: client.contact_email,
    ...clientPaymentLinkEmail({ contactName: client.contact_name || "", business: client.name, monthlyDollars: monthly, payUrl: `${portalUrl(origin, client.portal_token)}?pay=1` }),
  });
  if (!sent) return NextResponse.json({ error: "Price saved, but the email didn't send. Copy the portal link and send it yourself." }, { status: 502 });
  return NextResponse.json({ sent: true });
}
```

- [ ] **Step 2: Invoke `ui-ux-pro-max`** (it may already be loaded from Task 6; follow the existing dashboard look).

- [ ] **Step 3: Write `BillingControls.tsx`**

```tsx
"use client";

import { useState } from "react";
import { billingLabel, type DashboardClient } from "@/lib/dashboard-client";

const btn =
  "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";
const field = "bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";

/** Owner's billing box: current status, and (when no plan is active) set a price and email a Pay now link. */
export default function BillingControls({ client, onUpdated }: { client: DashboardClient; onUpdated: (c?: DashboardClient) => void }) {
  const [price, setPrice] = useState(client.monthly_rate ? String(client.monthly_rate) : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const active = client.has_subscription && (client.billing_status === "paid" || client.billing_status === "past_due");
  const label = billingLabel(client.billing_status) || "No plan yet";
  const tone =
    client.billing_status === "paid" ? "bg-success/15 text-success"
      : client.billing_status === "past_due" ? "bg-red-500/15 text-red-400"
        : "bg-border text-text-muted";

  async function send() {
    const amount = Number(price.trim());
    if (!window.confirm(`Email ${client.contact.email || "the client"} a payment link for $${amount.toLocaleString("en-US")}/month?`)) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.slug)}/payment-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthlyRate: price.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg(res.ok ? "Payment link sent." : data.error || "Couldn't send the link.");
      if (res.ok || res.status === 502) onUpdated();
    } catch {
      setMsg("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-6 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted uppercase tracking-wide">Billing</p>
        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${tone}`}>
          {label}
          {client.monthly_rate ? ` · $${client.monthly_rate.toLocaleString("en-US")}/mo` : ""}
        </span>
      </div>
      {!active && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={`mrate-${client.slug}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">
              Monthly price ($)
            </label>
            <input
              id={`mrate-${client.slug}`}
              inputMode="numeric"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ""))}
              className={`${field} w-32`}
              placeholder="2500"
            />
          </div>
          <button type="button" onClick={send} disabled={busy || !price.trim()} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy ? "Sending…" : "Send payment link"}
          </button>
        </div>
      )}
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </div>
  );
}
```

- [ ] **Step 4: Render on the work tab.** In `ClientDetail.tsx`:
  - Add `import BillingControls from "./BillingControls";`
  - Replace `{tab === "work" && <ClientWorkPanel key={client.slug} client={client} onUpdated={onUpdated} />}` with:

```tsx
        {tab === "work" && (
          <>
            <BillingControls key={`billing-${client.slug}`} client={client} onUpdated={onUpdated} />
            <ClientWorkPanel key={client.slug} client={client} onUpdated={onUpdated} />
          </>
        )}
```

- [ ] **Step 5: Billing chip in the list.** In `ClientList.tsx`:
  - Add `billingLabel` to imports: `import { billingLabel } from "@/lib/dashboard-client";`
  - Directly after the stage `<span …>{STAGE_LABELS[client.stage]}</span>`, add:

```tsx
                  {billingLabel(client.billing_status) && (
                    <span
                      className={`ml-1 inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                        client.billing_status === "paid" ? "bg-success/15 text-success" : client.billing_status === "past_due" ? "bg-red-500/15 text-red-400" : "bg-border text-text-muted"
                      }`}
                    >
                      {billingLabel(client.billing_status)}
                    </span>
                  )}
```

- [ ] **Step 6: Verify the endpoint.**
  - Without an owner cookie: `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3100/api/clients/x/payment-link -H "Content-Type: application/json" -d '{"monthlyRate":2500}'`
    Expected: `401`
  - With an owner session (sign in at `http://localhost:3100/sign-in?owner` in the screenshot browser, or reuse the cookie approach from the earlier leads test), send `{"monthlyRate":"50"}`.
    Expected: `400` "Enter a monthly price…"
  - Screenshot the dashboard client detail (work tab) once, check the billing box layout, then do a second round after any fix.

- [ ] **Step 7: Lint, test, commit**

Run: `npx eslint src/app/api/clients src/app/dashboard/_components/clients && npm test 2>&1 | tail -3`
Expected: clean and passing.

```bash
git add "src/app/api/clients/[slug]/payment-link/route.ts" src/app/dashboard/_components/clients/BillingControls.tsx src/app/dashboard/_components/clients/ClientDetail.tsx src/app/dashboard/_components/clients/ClientList.tsx
git commit -m "Dashboard: billing badges and Send payment link"
```

---

### Task 8: Build check and owner handoff

**Files:**
- None new. Only the verification commands below.

- [ ] **Step 1: Full checks**
  - Stop the dev server first (kill the PID listening on 3100 via `Get-NetTCPConnection -LocalPort 3100`).
  - Run: `npm test 2>&1 | tail -5`, then `npx eslint`, then `npx next build 2>&1 | tail -25`
  - Expected: all tests pass, lint is clean, and the build succeeds with `/api/stripe/webhook`, `/api/portal/[token]/checkout`, `/api/portal/[token]/billing-portal` and `/api/clients/[slug]/payment-link` listed.

- [ ] **Step 2: Remove local test secrets.** Remove `STRIPE_WEBHOOK_SECRET=whsec_localtest` from `.env.local` if Task 4 added it. Confirm `git status` shows no `.env*` files staged.

- [ ] **Step 3: Owner handoff message** (tell the user, don't do it yourself):
  1. Run `supabase/migrations/20261129_stripe_billing.sql` in the Supabase SQL editor. A copy is on the Desktop.
  2. Do the Stripe setup in **test mode**: API key → Vercel `STRIPE_SECRET_KEY`; webhook endpoint `https://jontri.com/api/stripe/webhook` with the 5 events → `STRIPE_WEBHOOK_SECRET`; turn on the Customer portal; create a $750-once coupon with promo code `FOUNDING`. Then say "push".
  3. After the push and redeploy, do a test sign-up with card `4242 4242 4242 4242` and code `FOUNDING`. Then check the dashboard shows **Paid** and the "💰 … paid $750" email arrived. Verify through the Supabase MCP (`select slug, billing_status, stripe_subscription_id, paid_at from clients order by created_at desc limit 3;`) and Vercel runtime logs.
  4. Switch to live keys once the test passes.
