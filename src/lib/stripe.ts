import Stripe from "stripe";

let client: Stripe | null = null;

/** Server-only Stripe client, or null when STRIPE_SECRET_KEY isn't set (online payment off). */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!client) client = new Stripe(key, { maxNetworkRetries: 1, timeout: 20_000 });
  return client;
}
