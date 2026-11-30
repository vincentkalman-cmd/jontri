import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeSiteFragment, localBusinessJsonLd, assemblePage } from "./site-html.ts";

test("sanitize removes scripts, frames, handlers and dangerous URLs; forces inert forms", () => {
  const dirty = `<main><script>alert(1)</script><SCRIPT src=x></SCRIPT><iframe src="https://evil"></iframe><object data=x></object><embed src=x>
<img src="https://ok.com/a.jpg" onerror="alert(1)" alt="a"><a href="javascript:alert(1)">x</a><a href=" JaVaScRiPt:alert(1)">y</a>
<img src="data:text/html,<script>">
<img src="data:image/png;base64,AAAA" alt="ok"><base href="https://evil"><meta http-equiv="refresh" content="0;url=https://evil">
<form action="https://evil/collect" method="post"><input name="n"></form><a href="tel:+13035550100">call</a><div onclick='x()'>d</div></main>`;
  const s = sanitizeSiteFragment(dirty);
  assert.doesNotMatch(s, /<script|<iframe|<object|<embed|<base|http-equiv|onerror|onclick|javascript:|data:text/i);
  assert.match(s, /data:image\/png;base64,AAAA/);
  assert.match(s, /<form action="#"/);
  assert.match(s, /href="tel:\+13035550100"/);
  assert.match(s, /src="https:\/\/ok\.com\/a\.jpg"/);
});

test("JSON-LD contains only known facts", () => {
  const ld = localBusinessJsonLd({ name: "Acme", phone: "", address: "", site: "", hours: "", area: "Denver", industry: "Plumbing" });
  assert.deepEqual(ld, { "@context": "https://schema.org", "@type": "LocalBusiness", name: "Acme", areaServed: "Denver" });
  const full = localBusinessJsonLd({ name: "Acme", phone: "(303) 555-0100", address: "1 Main St, Denver, CO 80202", site: "acme.com", hours: "Mon-Fri 8-6", area: "", industry: "" });
  assert.equal(full.telephone, "(303) 555-0100");
  assert.equal(full.url, "https://acme.com");
  assert.equal(full.address, "1 Main St, Denver, CO 80202");
  assert.equal(full.openingHours, "Mon-Fri 8-6");
});

test("assembled page: SEO head, layout, our chatbot script only, escaped title", () => {
  const plan = { brand: { primary: "#0f5e57", accent: "#f2a541", ink: "#16171b", bg: "#fbfaf7" }, fonts: { heading: "Fraunces", body: "Inter" }, tagline: "t", pages: [] };
  const page = { path: "/", kind: "home" as const, name: "Home", title: "Acme <Plumbing>", description: 'Fast "drains"' };
  const facts = { slug: "acme", name: "Acme", industry: "", site: "", phone: "", address: "", hours: "", area: "", bookingUrl: "", servicesOffered: "", images: [], pagesText: [] };
  const html = assemblePage({ plan, layout: { css: "body{}", header: "<header>H</header>", footer: "<footer>F</footer>" }, page, body: "<main><h1>Hi</h1><script>bad()</script></main>", facts, origin: "https://jontri.com" });
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<title>Acme &lt;Plumbing&gt;<\/title>/);
  assert.match(html, /<meta name="description" content="Fast &quot;drains&quot;">/);
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Fraunces[^"]*family=Inter/);
  assert.match(html, /<header>H<\/header>[\s\S]*<main><h1>Hi<\/h1>[\s\S]*<footer>F<\/footer>/);
  assert.doesNotMatch(html, /bad\(\)/);
  assert.match(html, /<script src="https:\/\/jontri\.com\/api\/chatbot\?client=acme&amp;color=%230f5e57"><\/script>/);
  assert.match(html, /application\/ld\+json/);
  assert.equal((html.match(/<script/g) || []).length, 2);
});

test("assembled page always has base spacing so sections never run edge to edge", () => {
  const plan = { brand: { primary: "#0f5e57", accent: "#f2a541", ink: "#16171b", bg: "#fbfaf7" }, fonts: { heading: "Inter", body: "Inter" }, tagline: "t", pages: [] };
  const facts = { slug: "a", name: "A", industry: "", site: "", phone: "", address: "", hours: "", area: "", bookingUrl: "", servicesOffered: "", images: [], pagesText: [] };
  const html = assemblePage({ plan, layout: { css: "body{}", header: "<header></header>", footer: "<footer></footer>" }, page: { path: "/", kind: "home", name: "Home", title: "t", description: "d" }, body: "<main><section><h1>x</h1></section></main>", facts, origin: "https://jontri.com" });
  assert.match(html, /\.container\{[^}]*max-width/);
  assert.match(html, /main>section\{[^}]*padding/);
  assert.ok(html.indexOf("main>section{") < html.indexOf("body{}"), "base CSS comes first so the layout can override it");
});

test("guard CSS after the layout keeps side padding and usable form fields", () => {
  const plan = { brand: { primary: "#0f5e57", accent: "#f2a541", ink: "#16171b", bg: "#fbfaf7" }, fonts: { heading: "Inter", body: "Inter" }, tagline: "t", pages: [] };
  const facts = { slug: "a", name: "A", industry: "", site: "", phone: "", address: "", hours: "", area: "", bookingUrl: "", servicesOffered: "", images: [], pagesText: [] };
  const html = assemblePage({ plan, layout: { css: ".container{padding:0}", header: "<header></header>", footer: "<footer></footer>" }, page: { path: "/contact", kind: "contact", name: "Contact", title: "t", description: "d" }, body: "<main></main>", facts, origin: "https://jontri.com" });
  const layoutAt = html.indexOf(".container{padding:0}");
  const guardAt = html.indexOf("/*guard*/");
  assert.ok(guardAt > layoutAt, "guard comes after the layout CSS");
  assert.match(html.slice(guardAt), /\.container\{[^}]*padding-inline:[^}]*!important/);
  assert.match(html, /input,textarea,select\{[^}]*width:100%[^}]*min-height:44px/);
});

test("sanitizer survives known bypasses (nesting, slash-handlers, encoded schemes, unclosed tags, svg/math, formaction)", async () => {
  const { sanitizeSiteFragment } = await import("./site-html.ts");
  const payloads = [
    "<scr<script>ipt src=https://evil/x.js>",
    "<me<meta>ta http-equiv=refresh content='0;url=https://evil'>",
    "<img/src=x/onerror=alert(1)>",
    "<svg/onload=alert(1)>",
    '<a href="&#106;avascript:alert(1)">x</a>',
    "<a href=\"java\tscript:alert(1)\">x</a>",
    "<a href=\"java\nscript:alert(1)\">x</a>",
    '<a href="javascript&colon;alert(1)">x</a>',
    '<form><button formaction="&#x6a;avascript:alert(1)">b</button></form>',
    "<script src=https://evil/x.js",
    "<math><mi xlink:href='javascript:alert(1)'>m</mi></math>",
    "<style>body{background:url(javascript:alert(1))}</style>",
    "<link rel=import href=https://evil>",
    "<iframe srcdoc='<script>alert(1)</script>'></iframe>",
    '<div style="background:url(javascript:alert(1))">d</div>',
  ];
  for (const p of payloads) {
    const out = sanitizeSiteFragment(`<main>${p}</main>`);
    assert.doesNotMatch(out, /<script|<svg|<math|<style|<link|<iframe|<meta|\son[a-z]+\s*=|javascript|formaction|srcdoc|style=/i, `${p} -> ${out}`);
  }
  // Ordinary site markup survives.
  const ok = sanitizeSiteFragment('<main><section class="section"><div class="container"><h1>Hi</h1><a class="btn" href="tel:+13035550100">Call</a><a href="/about">About</a><img src="https://x.co/a.jpg" alt="a"><form action="https://evil"><label for="n">Name</label><input id="n" name="n" type="text"><textarea name="m"></textarea><button type="submit">Send</button></form></div></section></main>');
  assert.match(ok, /<h1>Hi<\/h1>/);
  assert.match(ok, /href="tel:\+13035550100"/);
  assert.match(ok, /href="\/about"/);
  assert.match(ok, /<img src="https:\/\/x\.co\/a\.jpg" alt="a" \/?>/);
  assert.match(ok, /<form action="#">/);
  assert.match(ok, /<input id="n" name="n" type="text" \/?>/);
});

test("layout CSS can't close its style tag or pull in remote code", async () => {
  const { sanitizeCss } = await import("./site-html.ts");
  for (const css of ["a{}</sty</stylele><script>alert(1)</script>", "@import url(https://evil/x.css);body{}", "body{background:url(javascript:alert(1))}", "x{behavior:url(x.htc);width:expression(alert(1))}"]) {
    const out = sanitizeCss(css);
    assert.doesNotMatch(out, /<|@import|javascript:|expression\(|behavior:/i, `${css} -> ${out}`);
  }
  assert.equal(sanitizeCss(".a>.b{color:#111}"), ".a>.b{color:#111}");
});
