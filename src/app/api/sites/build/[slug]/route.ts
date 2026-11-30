import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { buildSite } from "@/lib/site-build";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One website build in its own function (started by provisioning; secret-protected).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  await buildSite(slug, process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin);
  return NextResponse.json({ done: true });
}
