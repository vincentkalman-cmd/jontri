import { getStripe } from "@/lib/stripe";
import { toInv, toSub, billingStats, type BillingStats, type Inv, type Sub } from "@/lib/billing-stats";

export type BillingResult = { ok: true; testMode: boolean; stats: BillingStats } | { ok: false; reason: "no_key" | "error"; error?: string };

let cache: { at: number; value: BillingResult } | null = null;
const TTL = 5 * 60_000;

/** Read-only Stripe numbers for the owner dashboard, cached 5 minutes per server instance. */
export async function loadBilling(opts: { refresh?: boolean } = {}): Promise<BillingResult> {
  const stripe = getStripe();
  if (!stripe) return { ok: false, reason: "no_key" };
  if (!opts.refresh && cache && Date.now() - cache.at < TTL) return cache.value;
  try {
    const since = Math.floor(Date.now() / 1000) - 400 * 86400;
    const [rawInv, rawSub] = await Promise.all([
      stripe.invoices.list({ created: { gte: since }, limit: 100, expand: ["data.customer"] }).autoPagingToArray({ limit: 2000 }),
      stripe.subscriptions.list({ status: "all", limit: 100, expand: ["data.customer"] }).autoPagingToArray({ limit: 1000 }),
    ]);
    const invoices = rawInv.map(toInv).filter((x): x is Inv => x !== null);
    const subs = rawSub.map(toSub).filter((x): x is Sub => x !== null);
    const key = process.env.STRIPE_SECRET_KEY || "";
    const value: BillingResult = { ok: true, testMode: /^(sk|rk)_test_/.test(key), stats: billingStats(invoices, subs, Date.now()) };
    cache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.error("loadBilling failed:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error", error: "Couldn't reach Stripe." };
  }
}
