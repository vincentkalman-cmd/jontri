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
