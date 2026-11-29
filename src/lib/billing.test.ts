import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  isBillingStatus, statusFromSubscription, fixedTierAmountCents, checkoutAmountCents, parseMonthlyDollars,
  hasActiveSubscription, checkoutParams, planStripeEvent, pickBillingTarget, verifyStripeSignature,
  settleWithLiveStatus, checkoutOutcome,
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

test("live subscription status wins over a stale event (late retry of an old failure)", () => {
  const failed = { kind: "status" as const, status: "past_due" as const, subscriptionId: "sub_1", slug: "acme", notify: "failed" as const };
  assert.deepEqual(settleWithLiveStatus(failed, "active"), { ...failed, status: "paid", notify: null });
  const paid = { kind: "status" as const, status: "paid" as const, subscriptionId: "sub_1", slug: "acme", notify: null };
  assert.deepEqual(settleWithLiveStatus(paid, "canceled"), { ...paid, status: "canceled", notify: "canceled" });
  assert.deepEqual(settleWithLiveStatus(paid, "past_due"), { ...paid, status: "past_due", notify: "failed" });
  // Unknown or unavailable live status: keep the event's own reading.
  assert.deepEqual(settleWithLiveStatus(failed, "incomplete"), failed);
  assert.deepEqual(settleWithLiveStatus(failed, null), failed);
});

test("checkout outcome: a second live subscription is flagged, a redelivery is a no-op", () => {
  assert.equal(checkoutOutcome({ billing_status: "unpaid", stripe_subscription_id: null }, "sub_2"), "apply");
  assert.equal(checkoutOutcome({ billing_status: "canceled", stripe_subscription_id: "sub_1" }, "sub_2"), "apply");
  assert.equal(checkoutOutcome({ billing_status: "paid", stripe_subscription_id: "sub_1" }, "sub_2"), "duplicate");
  assert.equal(checkoutOutcome({ billing_status: "past_due", stripe_subscription_id: "sub_1" }, "sub_2"), "duplicate");
  assert.equal(checkoutOutcome({ billing_status: "paid", stripe_subscription_id: "sub_2" }, "sub_2"), "same");
  // invoice.paid can land first and set paid without the id; checkout then fills it in.
  assert.equal(checkoutOutcome({ billing_status: "paid", stripe_subscription_id: null }, "sub_2"), "apply");
});
