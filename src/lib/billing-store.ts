import type Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getStripe } from "@/lib/stripe";
import { getTier } from "@/lib/tiers";
import { sendMail } from "@/lib/mailer";
import { checkoutParams, checkoutAmountCents, hasActiveSubscription, pickBillingTarget, settleWithLiveStatus, checkoutOutcome, type BillingAction } from "@/lib/billing";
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

/** The subscription's current status from Stripe, or null when Stripe isn't configured. Throws on API errors so the webhook retries. */
async function liveSubscriptionStatus(subscriptionId: string): Promise<string | null> {
  const stripe = getStripe();
  if (!stripe || !subscriptionId) return null;
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  return sub.status;
}

/** Apply a planned webhook action. Owner emails only when the status actually changes. Throws on database errors so Stripe retries. */
export async function applyBillingAction(a: BillingAction, origin: string): Promise<{ startSetup?: string }> {
  if (a.kind === "ignore") return {};
  const sb = getSupabaseAdmin();
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const dashboardUrl = `${origin}/dashboard`;

  if (a.kind === "checkout-completed") {
    const { data: current, error: readError } = await sb.from("clients").select(TARGET_COLUMNS).eq("slug", a.slug).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!current) {
      console.warn(`stripe: checkout completed for unknown client ${a.slug}`);
      return {};
    }
    const outcome = checkoutOutcome(current as Target, a.subscriptionId);
    if (outcome === "same") return {}; // redelivery
    if (outcome === "duplicate") {
      // Keep the first subscription on record; Vince cancels and refunds the extra one in Stripe.
      console.warn(`stripe: ${a.slug} completed a second checkout (${a.subscriptionId}) while ${current.stripe_subscription_id} is active`);
      if (owner) await sendMail({ to: owner, ...ownerPaymentEmail({ kind: "duplicate", business: current.name, amountCents: a.amountCents, dashboardUrl }) });
      return {};
    }
    const { error } = await sb
      .from("clients")
      .update({ billing_status: "paid", stripe_subscription_id: a.subscriptionId, paid_at: new Date().toISOString(), ...(a.customerId ? { stripe_customer_id: a.customerId } : {}) })
      .eq("slug", a.slug);
    if (error) throw new Error(error.message);
    if (owner) await sendMail({ to: owner, ...ownerPaymentEmail({ kind: "paid", business: current.name, amountCents: a.amountCents, dashboardUrl }) });
    return { startSetup: a.slug };
  }

  const target = await findTarget(a.subscriptionId, a.slug);
  if (!target) return {};
  a = settleWithLiveStatus(a, await liveSubscriptionStatus(a.subscriptionId));
  if (target.billing_status === a.status) return {};
  const patch: Record<string, unknown> = { billing_status: a.status };
  if (a.subscriptionId && !target.stripe_subscription_id) patch.stripe_subscription_id = a.subscriptionId;
  const { error } = await sb.from("clients").update(patch).eq("slug", target.slug);
  if (error) throw new Error(error.message);
  if (a.notify && owner) await sendMail({ to: owner, ...ownerPaymentEmail({ kind: a.notify, business: target.name, dashboardUrl }) });
  return {};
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
