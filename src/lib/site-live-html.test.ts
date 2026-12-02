import { test } from "node:test";
import assert from "node:assert/strict";
import { liveHtml, robotsTxt, sitemapXml, llmsTxt, previewFormNote, LIVE_CSP } from "./site-live-html.ts";

const PAGE = `<!doctype html><html><head><title>Acme</title></head><body><header>h</header><main><section><form action="#"><label>Name<input name="name"></label><textarea name="message"></textarea><button>Send</button></form></section></main><script src="http://localhost:3100/api/chatbot?client=acme&color=%2335e0c2"></script></body></html>`;

test("liveHtml points forms at the contact handler with a honeypot and page field", () => {
  const out = liveHtml(PAGE, { host: "acme.com", page: "/contact", appOrigin: "https://jontri.com" });
  assert.match(out, /<form action="\/_jontri\/contact" method="post">/);
  assert.match(out, /name="company_website"/);
  assert.match(out, /<input type="hidden" name="page" value="\/contact">/);
  assert.doesNotMatch(out, /action="#"/);
});

test("liveHtml adds a canonical link and loads the chatbot from the app origin", () => {
  const out = liveHtml(PAGE, { host: "acme.com", page: "/contact", appOrigin: "https://jontri.com" });
  assert.match(out, /<link rel="canonical" href="https:\/\/acme\.com\/contact">/);
  assert.match(out, /src="https:\/\/jontri\.com\/api\/chatbot\?client=acme/);
  assert.equal(liveHtml(PAGE, { host: "acme.com", page: "/", appOrigin: "https://jontri.com" }).includes('href="https://acme.com/"'), true);
});

test("liveHtml shows a thank-you or error note after posting", () => {
  assert.match(liveHtml(PAGE, { host: "acme.com", page: "/", appOrigin: "https://jontri.com", sent: "ok" }), /<main><div role="status"[^>]*>Thanks! Your message was sent/);
  assert.match(liveHtml(PAGE, { host: "acme.com", page: "/", appOrigin: "https://jontri.com", sent: "error" }), /role="alert"[^>]*>Please add a message or a way to reach you/);
  assert.doesNotMatch(liveHtml(PAGE, { host: "acme.com", page: "/", appOrigin: "https://jontri.com" }), /role="status"/);
});

test("robots, sitemap and llms are per host", () => {
  assert.equal(robotsTxt("acme.com"), "User-agent: *\nAllow: /\n\nSitemap: https://acme.com/sitemap.xml\n");
  const xml = sitemapXml("acme.com", ["/", "/about", "/services/a&b"]);
  assert.match(xml, /<loc>https:\/\/acme\.com\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/acme\.com\/services\/a&amp;b<\/loc>/);
  const llms = llmsTxt({ name: "Acme Plumbing", tagline: "Fast drains.", host: "acme.com", pages: [{ path: "/", title: "Home" }, { path: "/about", title: "About us" }] });
  assert.match(llms, /^# Acme Plumbing\n\n> Fast drains\.\n/);
  assert.match(llms, /- \[About us\]\(https:\/\/acme\.com\/about\)/);
});

test("previewFormNote explains the form works once live", () => {
  assert.match(previewFormNote(PAGE), /<\/form><p[^>]*>The form starts working once your site is live\.<\/p>/);
});

test("LIVE_CSP is the agreed policy", () => {
  assert.equal(
    LIVE_CSP,
    "default-src 'none'; script-src 'self' 'unsafe-inline' https://jontri.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://jontri.com; frame-src https://jontri.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
});

test("review fix: the live CSP lets the Jontri chatbot open its chat window (frame) from the app origin", async () => {
  const { liveCsp } = await import("./site-live-html.ts");
  const csp = liveCsp("https://jontri.com");
  assert.match(csp, /frame-src https:\/\/jontri\.com/);
  assert.match(csp, /script-src 'self' 'unsafe-inline' https:\/\/jontri\.com/);
  assert.match(csp, /connect-src https:\/\/jontri\.com/);
  assert.match(liveCsp("https://staging.jontri.com"), /frame-src https:\/\/staging\.jontri\.com/);
});
