import { NextRequest, NextResponse } from "next/server";
import { checkSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;

// POST /api/clients/<slug>/domain/check — owner "Check now" (owner only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const view = await checkSiteDomain((await params).slug, process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin);
  return view ? NextResponse.json({ view }) : NextResponse.json({ error: "No website yet." }, { status: 404 });
}
