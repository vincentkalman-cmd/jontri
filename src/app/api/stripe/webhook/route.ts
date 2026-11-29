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
