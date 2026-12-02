import { NextRequest, NextResponse } from "next/server";
import { getLiveSiteByHost, getSitePage, getVersionMeta } from "@/lib/site-store";
import { liveHtml, robotsTxt, sitemapXml, llmsTxt, LIVE_CSP } from "@/lib/site-live-html";
import { createHash } from "node:crypto";
import { rateLimit } from "@/lib/ratelimit";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { parseLead, safePagePath } from "@/lib/site-leads";
import { clientSiteLeadEmail } from "@/lib/lifecycle-emails";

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

// Contact form on a live client website: save the lead, email the business, send the visitor back.
export async function POST(request: NextRequest, ctx: Ctx) {
  const { segs, site } = await resolve(ctx);
  if (!site) return notFound();
  if ("/" + segs.join("/") !== "/_jontri/contact") return new NextResponse("Method not allowed", { status: 405 });
  const limited = rateLimit(request, { limit: 5, windowMs: 60 * 60_000 });
  if (limited) return limited;
  if (Number(request.headers.get("content-length") || 0) > 20_000) return new NextResponse("Too large", { status: 413 });
  const fields: Record<string, string> = {};
  try {
    if ((request.headers.get("content-type") || "").includes("application/json")) {
      const j = (await request.json()) as Record<string, unknown>;
      for (const [k, v] of Object.entries(j || {})) if (typeof v === "string") fields[k] = v;
    } else {
      for (const [k, v] of (await request.formData()).entries()) if (typeof v === "string") fields[k] = v;
    }
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }
  const page = safePagePath(fields.page);
  const back = (sent: "1" | "0") => new NextResponse(null, { status: 303, headers: { Location: `${page}?sent=${sent}`, "X-Jontri-Site": site.slug } });
  const r = parseLead(fields);
  if (!r.ok) return back(r.spam ? "1" : "0");
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  const sb = getSupabaseAdmin();
  const { data: row } = await sb
    .from("site_leads")
    .insert({
      slug: site.slug,
      name: r.lead.name || null,
      email: r.lead.email || null,
      phone: r.lead.phone || null,
      message: r.lead.message || null,
      extra: r.lead.extra,
      ip_hash: createHash("sha256").update(ip + (process.env.CRON_SECRET || "")).digest("hex"),
    })
    .select("id")
    .single();
  const { data: client } = await sb.from("clients").select("name, contact_email").eq("slug", site.slug).maybeSingle();
  if (row && client?.contact_email) {
    const sent = await sendMail({ to: client.contact_email as string, replyTo: r.lead.email || undefined, ...clientSiteLeadEmail({ business: client.name as string, lead: r.lead, host: site.canonicalHost }) });
    if (sent) await sb.from("site_leads").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
  }
  return back("1");
}
