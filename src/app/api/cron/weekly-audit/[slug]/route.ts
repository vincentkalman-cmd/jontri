import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { auditClient } from "@/lib/weekly-audit-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One client's weekly audit (called by the Monday fan-out).
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await auditClient(slug, origin, { send: true });
  return r ? NextResponse.json(r) : NextResponse.json({ error: "Client not found" }, { status: 404 });
}
