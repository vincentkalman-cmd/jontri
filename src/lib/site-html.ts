/** Website pages: sanitize model HTML (allow-list parser), build JSON-LD from known facts only, assemble full documents. */
import sanitizeHtml from "sanitize-html";
import type { SitePlan, SitePage, SiteFacts } from "./site-plan";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A real HTML parser with an allow-list: these pages go live unsandboxed on clients' domains (3b),
// so regex cleaning isn't enough (nested tags, encoded "javascript:", slash-separated handlers…).
const ALLOWED_TAGS = [
  "header", "footer", "nav", "main", "section", "article", "aside", "div", "span", "p", "br", "hr",
  "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "b", "i", "small", "blockquote", "address", "time",
  "ul", "ol", "li", "dl", "dt", "dd", "a", "img", "figure", "figcaption", "picture",
  "table", "thead", "tbody", "tr", "th", "td", "caption",
  "form", "fieldset", "legend", "label", "input", "textarea", "select", "option", "button",
];

const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    "*": ["class", "id", "role", "aria-*", "title", "lang"],
    a: ["href", "target", "rel"],
    img: ["src", "alt", "width", "height", "loading", "decoding"],
    time: ["datetime"],
    form: ["action", "method"],
    label: ["for"],
    input: ["type", "name", "placeholder", "required", "autocomplete", "inputmode", "value"],
    textarea: ["name", "placeholder", "required", "rows"],
    select: ["name", "required"],
    option: ["value", "selected"],
    button: ["type"],
    th: ["scope", "colspan", "rowspan"],
    td: ["colspan", "rowspan"],
  },
  allowedSchemes: ["http", "https", "tel", "mailto"],
  allowedSchemesByTag: { img: ["https", "data"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  transformTags: {
    form: () => ({ tagName: "form", attribs: { action: "#" } }),
    // Images: https, or inline data only when it really is an image.
    img: (tagName, attribs) => {
      const src = attribs.src || "";
      if (/^data:/i.test(src) && !/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(src)) delete attribs.src;
      return { tagName, attribs };
    },
  },
};

export function sanitizeSiteFragment(html: string): string {
  return sanitizeHtml(html || "", SANITIZE);
}

/** Layout CSS goes inside <style>: no way to close the tag, import remote CSS, or run script-like values. */
export function sanitizeCss(css: string): string {
  return (css || "")
    .replace(/</g, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\(\s*['"]?\s*(javascript|vbscript|data:text)[^)]*\)/gi, "none")
    .replace(/expression\s*\(/gi, "(")
    .replace(/behavior\s*:[^;}]*;?/gi, "")
    .replace(/-moz-binding\s*:[^;}]*;?/gi, "");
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
<style>${sanitizeCss(a.layout.css)}</style>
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
