import { NextRequest, NextResponse } from "next/server";
import { runClientSetup } from "@/lib/client-setup";

// Chatbot scrape + SEO audit + AI-search analysis + Vapi all run in parallel.
export const maxDuration = 120;

// POST /api/clients/<slug>/setup-all — provision every service as drafts for review (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await runClientSetup(slug, origin);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({
    stage: r.stage,
    results: r.results.map(({ service, status, detail, embedCode, assistantId, scores, aiScore }) => ({ service, status, detail, embedCode, assistantId, scores, aiScore })),
  });
}
