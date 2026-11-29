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

type StatusAction = Extract<BillingAction, { kind: "status" }>;

/** Webhook retries can arrive late; the subscription's live status from Stripe is the truth when we have it. */
export function settleWithLiveStatus(a: StatusAction, liveStatus: string | null): StatusAction {
  const live = liveStatus ? statusFromSubscription(liveStatus) : null;
  if (!live) return a;
  return { ...a, status: live, notify: live === "past_due" ? "failed" : live === "canceled" ? "canceled" : null };
}

/** A completed checkout: apply it, ignore a redelivery, or flag a second live subscription (client paid twice). */
export function checkoutOutcome(c: { billing_status: string | null; stripe_subscription_id: string | null }, subscriptionId: string): "apply" | "same" | "duplicate" {
  if (c.stripe_subscription_id === subscriptionId) return "same";
  return hasActiveSubscription(c) ? "duplicate" : "apply";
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
