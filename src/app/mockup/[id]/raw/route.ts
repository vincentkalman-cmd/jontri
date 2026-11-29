import { NextResponse } from "next/server";
import { isMockupId } from "@/lib/mockup-prompt";
import { getMockup } from "@/lib/mockup-store";

export const dynamic = "force-dynamic";

// The only place generated HTML is served. Opaque-origin sandbox: it can run its own
// scripts but can't read jontri.com cookies or storage.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = isMockupId(id) ? await getMockup(id) : null;
  if (!m || m.status !== "ready" || !m.html || Date.parse(m.expires_at) < Date.now()) {
    return new NextResponse("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" } });
  }
  return new NextResponse(m.html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}
