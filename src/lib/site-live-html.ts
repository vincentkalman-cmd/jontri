/** Turns a stored site page into the public live page, plus robots/sitemap/llms. Pure — no imports. */

/** The chatbot script, its chat-window iframe and its API all come from the Jontri app origin. */
export function liveCsp(appOrigin: string): string {
  return `default-src 'none'; script-src 'self' 'unsafe-inline' ${appOrigin}; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src ${appOrigin}; frame-src ${appOrigin}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
}
export const LIVE_CSP = liveCsp("https://jontri.com");

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const NOTE = "margin:0 0 16px;padding:12px 16px;border-radius:10px;font:600 15px/1.5 system-ui,sans-serif;";

export function liveHtml(html: string, o: { host: string; page: string; appOrigin: string; sent?: "ok" | "error" }): string {
  const url = `https://${o.host}${o.page === "/" ? "/" : o.page}`;
  const trap =
    `<input type="hidden" name="page" value="${esc(o.page)}">` +
    `<div aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden"><label>Leave this empty<input type="text" name="company_website" tabindex="-1" autocomplete="off"></label></div>`;
  let out = html.replace(/<form\b[^>]*>/gi, `<form action="/_jontri/contact" method="post">${trap}`);
  // The chatbot always loads from Jontri, whatever origin the page was built on.
  out = out.replace(/src="[^"]*\/api\/chatbot\?/g, `src="${o.appOrigin}/api/chatbot?`);
  out = out.replace(/<\/head>/i, `<link rel="canonical" href="${esc(url)}"></head>`);
  if (o.sent === "ok")
    out = out.replace(/<main\b[^>]*>/i, (m) => `${m}<div role="status" class="container" style="${NOTE}background:#e8fbf6;color:#0b4d40">Thanks! Your message was sent. We'll be in touch soon.</div>`);
  if (o.sent === "error")
    out = out.replace(/<main\b[^>]*>/i, (m) => `${m}<div role="alert" class="container" style="${NOTE}background:#fff1ee;color:#8f3328">Please add a message or a way to reach you, then send again.</div>`);
  return out;
}

export function robotsTxt(host: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`;
}

export function sitemapXml(host: string, paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${esc(`https://${host}${p === "/" ? "/" : p}`)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function llmsTxt(o: { name: string; tagline: string; host: string; pages: { path: string; title: string }[] }): string {
  const lines = o.pages.map((p) => `- [${p.title}](https://${o.host}${p.path === "/" ? "/" : p.path})`);
  return `# ${o.name}\n\n> ${o.tagline}\n\n## Pages\n\n${lines.join("\n")}\n`;
}

export function previewFormNote(html: string): string {
  return html.replace(/<\/form>/gi, `</form><p style="margin:8px 0 0;font:500 14px/1.5 system-ui,sans-serif;opacity:.75">The form starts working once your site is live.</p>`);
}
