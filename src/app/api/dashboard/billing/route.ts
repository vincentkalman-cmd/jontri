import { NextRequest, NextResponse } from "next/server";
import { loadBilling } from "@/lib/billing-fetch";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// GET /api/dashboard/billing — read-only Stripe numbers (owner only, via middleware).
export async function GET(request: NextRequest) {
  const result = await loadBilling({ refresh: request.nextUrl.searchParams.get("refresh") === "1" });
  if (!result.ok) return NextResponse.json(result, { status: result.reason === "no_key" ? 200 : 502 });
  const { data } = await getSupabaseAdmin().from("clients").select("slug, name, stripe_customer_id").not("stripe_customer_id", "is", null);
  const clients = Object.fromEntries((data || []).map((c) => [c.stripe_customer_id as string, { slug: c.slug as string, name: c.name as string }]));
  return NextResponse.json({ ...result, clients });
}
