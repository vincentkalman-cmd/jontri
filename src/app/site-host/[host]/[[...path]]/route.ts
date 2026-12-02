import { NextRequest, NextResponse } from "next/server";
import { getLiveSiteByHost, getSitePage, getVersionMeta } from "@/lib/site-store";
import { liveHtml, robotsTxt, sitemapXml, llmsTxt, LIVE_CSP } from "@/lib/site-live-html";

export const dynamic = "force-dynamic";

const APP_ORIGIN = "https://jontri.com";
const base = () => (process.env.SITES_BASE_DOMAIN || "").trim().toLowerCase();
const notFound = (slug?: string) =>
  new NextResponse("<!doctype html><title>Not found</title><p>Page not found.</p>", {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex", ...(slug ? { "X-Jontri-Site": slug } : {}) },
  });
const cache = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" };

type Ctx = { params: Promise<{ host: string; path?: string[] }> };

async function resolve(ctx: Ctx) {
  const { host, path } = await ctx.params;
  const h = decodeURIComponent(host).toLowerCase();
  const segs = (path || []).map((s) => decodeURIComponent(s));
  const site = await getLiveSiteByHost(h, base());
  return { h, segs, site };
}

// Public client website (middleware rewrites non-Jontri hosts here).
export async function GET(request: NextRequest, ctx: Ctx) {
  const { segs, site } = await resolve(ctx);
  if (!site) return notFound();
  const p = "/" + segs.join("/");
  if (site.redirectTo) return NextResponse.redirect(`${site.redirectTo}${p === "/" ? "" : p}${request.nextUrl.search}`, 301);
  const head = { "X-Jontri-Site": site.slug };
  if (p === "/_jontri/contact") return new NextResponse("Method not allowed", { status: 405, headers: { ...head, Allow: "POST" } });
  if (p === "/robots.txt") return new NextResponse(robotsTxt(site.canonicalHost), { headers: { ...head, ...cache, "Content-Type": "text/plain; charset=utf-8" } });
  if (p === "/sitemap.xml" || p === "/llms.txt") {
    const meta = await getVersionMeta(site.slug, site.liveVersion);
    if (!meta) return notFound(site.slug);
    if (p === "/sitemap.xml")
      return new NextResponse(sitemapXml(site.canonicalHost, meta.pages.map((x) => x.path)), { headers: { ...head, ...cache, "Content-Type": "application/xml; charset=utf-8" } });
    return new NextResponse(llmsTxt({ ...meta, host: site.canonicalHost }), { headers: { ...head, ...cache, "Content-Type": "text/plain; charset=utf-8" } });
  }
  const pagePath = p === "/" ? "/" : p.replace(/\/+$/, "");
  const page = await getSitePage(site.slug, site.liveVersion, pagePath);
  if (!page) return notFound(site.slug);
  const sentParam = request.nextUrl.searchParams.get("sent");
  const html = liveHtml(page.html, { host: site.canonicalHost, page: pagePath, appOrigin: APP_ORIGIN, sent: sentParam === "1" ? "ok" : sentParam === "0" ? "error" : undefined });
  return new NextResponse(html, {
    headers: { ...head, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": LIVE_CSP, ...(sentParam ? { "Cache-Control": "no-store" } : cache) },
  });
}
