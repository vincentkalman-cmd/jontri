/** Website pages: sanitize model HTML, build JSON-LD from known facts only, assemble full documents. Pure — type imports only. */
import type { SitePlan, SitePage, SiteFacts } from "./site-plan";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function sanitizeSiteFragment(html: string): string {
  return (html || "")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/<(iframe|object)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(iframe|object|embed|base)\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src|action|formaction|xlink:href)\s*=\s*("|')?\s*(?:javascript|vbscript):[^"'>]*\2?/gi, ' $1="#"')
    .replace(/\s(href|src)\s*=\s*("|')?\s*data:(?!image\/)[^"'>]*\2?/gi, ' $1="#"')
    .replace(/<form\b[^>]*>/gi, '<form action="#">');
}

export function localBusinessJsonLd(f: Pick<SiteFacts, "name" | "phone" | "address" | "site" | "hours" | "area" | "industry">): Record<string, unknown> {
  const ld: Record<string, unknown> = { "@context": "https://schema.org", "@type": "LocalBusiness", name: f.name };
  if (f.phone) ld.telephone = f.phone;
  if (f.address) ld.address = f.address;
  if (f.site) ld.url = /^https?:\/\//.test(f.site) ? f.site : `https://${f.site}`;
  if (f.hours) ld.openingHours = f.hours;
  if (f.area) ld.areaServed = f.area;
  return ld;
}

/** Always-on spacing so sections never run edge to edge even if a page skips the shared classes. The layout CSS loads after and can override. */
const BASE_CSS =
  "*,*::before,*::after{box-sizing:border-box}body{margin:0}img{max-width:100%;height:auto}" +
  ".container{width:100%;max-width:1120px;margin-inline:auto;padding-inline:clamp(20px,4vw,32px)}" +
  "main>section{padding-block:clamp(48px,7vw,96px)}" +
  ".btn{white-space:nowrap;display:inline-flex;align-items:center;min-height:44px}" +
  "input,textarea,select{width:100%;min-height:44px;padding:10px 12px;font:inherit;border:1px solid #c9c9c9;border-radius:10px;background:#fff;color:inherit}textarea{min-height:120px}label{display:block;margin:14px 0 6px;font-weight:600}";

/** Loaded after the layout CSS: the few rules a page can't do without, whatever the layout says. */
const GUARD_CSS = "/*guard*/.container{padding-inline:clamp(20px,5vw,32px)!important;box-sizing:border-box}header nav a{white-space:nowrap}";

export function assemblePage(a: { plan: SitePlan; layout: { css: string; header: string; footer: string }; page: SitePage; body: string; facts: SiteFacts; origin: string }): string {
  const fam = (n: string) => `family=${encodeURIComponent(n).replace(/%20/g, "+")}:wght@400;600;700`;
  const fonts = `https://fonts.googleapis.com/css2?${fam(a.plan.fonts.heading)}${a.plan.fonts.body !== a.plan.fonts.heading ? `&${fam(a.plan.fonts.body)}` : ""}&display=swap`;
  const chat = `${a.origin}/api/chatbot?client=${encodeURIComponent(a.facts.slug)}&color=${encodeURIComponent(a.plan.brand.primary)}`;
  const ld = JSON.stringify(localBusinessJsonLd(a.facts)).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(a.page.title)}</title>
<meta name="description" content="${esc(a.page.description)}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${esc(fonts)}">
<style>${BASE_CSS}</style>
<style>${a.layout.css.replace(/<\/style/gi, "")}</style>
<style>${GUARD_CSS}</style>
<script type="application/ld+json">${ld}</script>
</head>
<body>
${sanitizeSiteFragment(a.layout.header)}
${sanitizeSiteFragment(a.body)}
${sanitizeSiteFragment(a.layout.footer)}
<script src="${esc(chat)}"></script>
</body>
</html>`;
}
