import { NextResponse } from "next/server";
import { getSiteByToken, getSitePage } from "@/lib/site-store";
import { previewVersion } from "@/lib/site-plan";
import { previewFormNote } from "@/lib/site-live-html";

export const dynamic = "force-dynamic";

const CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src 'self'; form-action 'none'; base-uri 'none'";
const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" } });

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; path?: string[] }> }) {
  const { token, path } = await params;
  const site = await getSiteByToken(token);
  const version = site ? previewVersion(site, site.viewer) : null;
  if (!site || !version) return notFound();
  const pagePath = "/" + (path || []).join("/");
  const page = await getSitePage(site.slug, version, pagePath === "/" ? "/" : pagePath.replace(/\/+$/, ""));
  if (!page) return notFound();
  // Keep navigation inside the preview: "/about" -> "/site-preview/<token>/raw/about".
  const html = previewFormNote(page.html).replace(/href="\/(?!\/)([^"]*)"/g, (_m, p: string) => `href="/site-preview/${token}/raw/${p}"`);
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP, "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" } });
}
