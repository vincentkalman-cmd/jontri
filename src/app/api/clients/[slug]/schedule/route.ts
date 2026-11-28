import { NextRequest, NextResponse } from "next/server";
import { saveSchedule } from "@/lib/schedule-store";

// PUT /api/clients/<slug>/schedule — owner saves a client's AI answering schedule (admin: middleware-protected).
export async function PUT(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const raw = await request.json().catch(() => null);
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await saveSchedule(slug, raw, "owner", origin);
  return NextResponse.json(r.body, { status: r.status });
}
