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
