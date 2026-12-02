# Website 3b — Domains, Go-Live, Contact Form, Audit Checks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Client-approved websites go live automatically on a free subdomain and then on the client's own domain, with per-domain robots/sitemap/llms, a working contact form that emails the business and saves leads, and Monday-audit checks of the live site.

**Architecture:** Middleware detects non-Jontri hosts and rewrites them to an internal `/site-host/<host>/…` route handler that serves the site's `live_version` (GET) and receives contact-form posts (POST). Domain connection talks to the Vercel REST API from a small server module; all decisions (host routing, domain normalising, DNS records, domain state, go-live rules, lead parsing, HTML transforms, audit checks, cron actions) live in pure, unit-tested modules. An hourly cron re-checks pending domains, nudges, retries lead emails and sweeps go-live.

**Tech Stack:** Next.js 16 App Router (route handlers, middleware, `after()`), Supabase service role, Vercel REST API (`api.vercel.com`), Zoho `sendMail`, node:test.

**Spec:** `docs/superpowers/specs/2026-12-01-website-3b-domains-golive-design.md`

## Global Constraints

- jontri.com behaviour must not change: app hosts are `jontri.com`, `www.jontri.com`, `localhost`, `127.0.0.1`, any `*.vercel.app`, and the host of `NEXT_PUBLIC_SITE_URL`.
- `/site-host/*` requested on an app host returns 404 (client sites are never served under jontri.com).
- `SITES_BASE_DOMAIN` unset ⇒ no subdomains; a site waits for its own verified domain.
- Live response headers: `X-Jontri-Site: <slug>`, CSP exactly `default-src 'none'; script-src 'self' 'unsafe-inline' https://jontri.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://jontri.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
- DNS records: A `@` → `76.76.21.21`; CNAME `www` → `cname.vercel-dns.com`.
- Contact form: honeypot field `company_website`; 5 posts per IP per site per hour; body ≤ 20 KB; message ≤ 5,000 chars; extra ≤ 10 keys × 500 chars; IP stored only as `sha256(ip + CRON_SECRET)`.
- Domain checks: hourly; pending > 14 days ⇒ `error` "DNS never pointed to us"; one nudge after 3 days.
- Pure modules in `src/lib/*.ts` use type-only imports of other lib modules; tests import with `.ts`.
- Migrations applied via Supabase MCP `apply_migration` after telling the user what it does; also saved under `supabase/migrations/`.
- Secrets (`VERCEL_TOKEN`) added only with the user's explicit OK, piped into `vercel env add` without displaying.
- No `transition-all`; only transform/opacity animations; dev server on port 3100; never run `next build` while dev runs (stop it and confirm port 3100 is free first).
- Commits: stage explicit paths; trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never push without the user saying "push".

## Review Focus

1. `jontri.com/site-host/acme.com/` must 404, and an unknown host must 404 — never another client's site (test: `routeFor` in Task 1).
2. Host headers with port, upper case or trailing dot (`Acme.com.:443`) must resolve to the same site (test: `siteHostFor` in Task 1).
3. The form redirect must stay on the same site and path — no open redirect via the posted `page` field (test: `safePagePath` in Task 3).
4. Two go-live calls at once (client approve + cron) must not send duplicate "live" emails (conditional update; manual check in Task 4 step 8).
5. A domain added to another Vercel account returns TXT verification — the card must show that record, not "waiting for DNS" forever (test: `domainState` in Task 4).

---

### Task 1: Schema, host routing and domain helpers

**Files:**
- Create: `supabase/migrations/20261201_site_domains.sql`
- Create: `src/lib/site-domains.ts`, `src/lib/site-domains.test.ts`
- Modify: `src/middleware.ts`

**Interfaces:**
- Produces: `siteHostFor(host: string | null, extraAppHost?: string): string | null`;
  `routeFor(host: string | null, pathname: string, extraAppHost?: string): { kind: "app" } | { kind: "block" } | { kind: "site"; rewrite: string }`;
  `normalizeDomain(input: string, baseDomain?: string): { ok: true; domain: string } | { ok: false; error: string }`;
  `dnsRecords(domain: string, verification?: { type: string; domain: string; value: string }[]): { type: string; name: string; value: string }[]`;
  `subdomainFor(name: string, taken: string[]): string`.

- [ ] **Step 1: Write the migration file** `supabase/migrations/20261201_site_domains.sql`

```sql
-- Website 3b: live sites on subdomains and client domains, contact-form leads.
alter table public.sites add column if not exists subdomain text;
alter table public.sites add column if not exists domain text;
alter table public.sites add column if not exists domain_status text;
alter table public.sites add column if not exists domain_error text;
alter table public.sites add column if not exists domain_added_at timestamptz;
alter table public.sites add column if not exists domain_checked_at timestamptz;
alter table public.sites add column if not exists live_version int;
alter table public.sites add column if not exists live_at timestamptz;
alter table public.sites add column if not exists domain_live_at timestamptz;
alter table public.sites add column if not exists nudged_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sites_domain_status_check') then
    alter table public.sites add constraint sites_domain_status_check check (domain_status is null or domain_status in ('pending', 'verified', 'error'));
  end if;
end $$;
create unique index if not exists sites_subdomain_key on public.sites (subdomain) where subdomain is not null;
create unique index if not exists sites_domain_key on public.sites (domain) where domain is not null;

create table if not exists public.site_leads (
  id bigint generated always as identity primary key,
  slug text not null,
  name text,
  email text,
  phone text,
  message text,
  extra jsonb not null default '{}'::jsonb,
  ip_hash text,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists site_leads_slug_created_idx on public.site_leads (slug, created_at);
alter table public.site_leads enable row level security;
```

- [ ] **Step 2: Tell the user what the migration does, then apply it** with Supabase MCP `apply_migration` (project `vamujghcsxtjxgtmufte`, name `site_domains`). Verify: `select column_name from information_schema.columns where table_name='sites' and column_name in ('subdomain','domain','live_version')` → 3 rows; `select count(*) from site_leads` → 0.

- [ ] **Step 3: Write the failing test** `src/lib/site-domains.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { siteHostFor, routeFor, normalizeDomain, dnsRecords, subdomainFor } from "./site-domains.ts";

test("siteHostFor: app hosts are null, others normalised", () => {
  for (const h of ["jontri.com", "www.jontri.com", "WWW.JONTRI.COM:443", "localhost:3100", "127.0.0.1:3100", "jontri-abc123.vercel.app", "", null]) assert.equal(siteHostFor(h), null, String(h));
  assert.equal(siteHostFor("staging.jontri.com", "staging.jontri.com"), null);
  assert.equal(siteHostFor("Acme.com.:443"), "acme.com");
  assert.equal(siteHostFor("www.acme.com"), "www.acme.com");
  assert.equal(siteHostFor("acme-plumbing.jontrisites.com"), "acme-plumbing.jontrisites.com");
});

test("routeFor: site hosts rewrite, app hosts pass, /site-host on app hosts is blocked", () => {
  assert.deepEqual(routeFor("acme.com", "/"), { kind: "site", rewrite: "/site-host/acme.com" });
  assert.deepEqual(routeFor("acme.com", "/services/drains"), { kind: "site", rewrite: "/site-host/acme.com/services/drains" });
  assert.deepEqual(routeFor("acme.com", "/_jontri/contact"), { kind: "site", rewrite: "/site-host/acme.com/_jontri/contact" });
  assert.deepEqual(routeFor("jontri.com", "/dashboard"), { kind: "app" });
  assert.deepEqual(routeFor("jontri.com", "/site-host/acme.com"), { kind: "block" });
  assert.deepEqual(routeFor("localhost:3100", "/site-host"), { kind: "block" });
});

test("normalizeDomain tidies what people paste", () => {
  for (const [input, out] of [["acme.com", "acme.com"], ["  https://www.Acme.com/contact?x=1 ", "acme.com"], ["http://acme.co.uk:8080", "acme.co.uk"], ["acme.com.", "acme.com"], ["shop.acme.com", "shop.acme.com"]] as const) {
    assert.deepEqual(normalizeDomain(input), { ok: true, domain: out }, input);
  }
});

test("normalizeDomain rejects bad and reserved domains with plain errors", () => {
  for (const input of ["", "acme", "192.168.1.1", "ac me.com", "-acme.com", "acme-.com", "jontri.com", "x.jontri.com", "foo.vercel.app", "localhost", "café.com", `${"a".repeat(64)}.com`]) {
    const r = normalizeDomain(input);
    assert.equal(r.ok, false, input);
    if (!r.ok) assert.ok(r.error.length > 10);
  }
  assert.equal(normalizeDomain("acme.jontrisites.com", "jontrisites.com").ok, false);
  assert.equal(normalizeDomain("jontrisites.com", "jontrisites.com").ok, false);
});

test("dnsRecords: apex A, www CNAME, plus Vercel verification TXT with a relative name", () => {
  assert.deepEqual(dnsRecords("acme.com"), [
    { type: "A", name: "@", value: "76.76.21.21" },
    { type: "CNAME", name: "www", value: "cname.vercel-dns.com" },
  ]);
  const r = dnsRecords("acme.com", [{ type: "TXT", domain: "_vercel.acme.com", value: "vc-domain-verify=acme.com,abc" }]);
  assert.deepEqual(r[2], { type: "TXT", name: "_vercel", value: "vc-domain-verify=acme.com,abc" });
});

test("subdomainFor: kebab of the business name, numbered on collision", () => {
  assert.equal(subdomainFor("Acme Plumbing & Heating, LLC", []), "acme-plumbing-and-heating-llc");
  assert.equal(subdomainFor("Acme Plumbing", ["acme-plumbing"]), "acme-plumbing-2");
  assert.equal(subdomainFor("Acme Plumbing", ["acme-plumbing", "acme-plumbing-2"]), "acme-plumbing-3");
  assert.equal(subdomainFor("!!!", []), "site");
  assert.ok(subdomainFor("A".repeat(80), []).length <= 40);
});
```

- [ ] **Step 4: Run it** — `node --test src/lib/site-domains.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 5: Implement** `src/lib/site-domains.ts`

```ts
/** Host routing and domain helpers for live client websites. Pure — no imports. */

const APP_HOSTS = ["jontri.com", "www.jontri.com", "localhost", "127.0.0.1"];

const bareHost = (host: string) => host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

/** The client-site host for a request, or null when the request is for the Jontri app itself. */
export function siteHostFor(host: string | null, extraAppHost?: string): string | null {
  if (!host) return null;
  const h = bareHost(host);
  if (!h) return null;
  if (APP_HOSTS.includes(h) || h.endsWith(".vercel.app")) return null;
  if (extraAppHost && h === bareHost(extraAppHost)) return null;
  return h;
}

export function routeFor(host: string | null, pathname: string, extraAppHost?: string): { kind: "app" } | { kind: "block" } | { kind: "site"; rewrite: string } {
  const site = siteHostFor(host, extraAppHost);
  if (site) return { kind: "site", rewrite: `/site-host/${site}${pathname === "/" ? "" : pathname}` };
  if (pathname === "/site-host" || pathname.startsWith("/site-host/")) return { kind: "block" };
  return { kind: "app" };
}

export function normalizeDomain(input: string, baseDomain?: string): { ok: true; domain: string } | { ok: false; error: string } {
  let s = (input || "").trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
  if (!s) return { ok: false, error: "Type your domain, like yourbusiness.com." };
  if (/[^a-z0-9.-]/.test(s)) return { ok: false, error: "Use letters, numbers and dashes only, like yourbusiness.com." };
  if (/^\d+(\.\d+){3}$/.test(s)) return { ok: false, error: "That's an IP address. Type your domain name, like yourbusiness.com." };
  const labels = s.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels[labels.length - 1])) return { ok: false, error: "Add the ending of your domain, like .com." };
  if (s.length > 253 || labels.some((l) => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) return { ok: false, error: "That doesn't look like a domain. Check the spelling." };
  const base = (baseDomain || "").toLowerCase();
  if (s === "jontri.com" || s.endsWith(".jontri.com") || s.endsWith(".vercel.app") || (base && (s === base || s.endsWith(`.${base}`)))) {
    return { ok: false, error: "That domain belongs to Jontri. Use your business's own domain." };
  }
  return { ok: true, domain: s };
}

export function dnsRecords(domain: string, verification: { type: string; domain: string; value: string }[] = []): { type: string; name: string; value: string }[] {
  const rel = (fqdn: string) => (fqdn === domain ? "@" : fqdn.endsWith(`.${domain}`) ? fqdn.slice(0, -(domain.length + 1)) : fqdn);
  return [
    { type: "A", name: "@", value: "76.76.21.21" },
    { type: "CNAME", name: "www", value: "cname.vercel-dns.com" },
    ...verification.map((v) => ({ type: v.type, name: rel(v.domain), value: v.value })),
  ];
}

export function subdomainFor(name: string, taken: string[]): string {
  const base =
    name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "") || "site";
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) {
    const c = `${base}-${i}`;
    if (!taken.includes(c)) return c;
  }
}
```

- [ ] **Step 6: Run it** — Expected: PASS (6 tests).

- [ ] **Step 7: Middleware host routing** — in `src/middleware.ts`:
  - add `import { routeFor } from "@/lib/site-domains";`
  - at the top of `middleware()` (before `protectedPaths`):

```ts
  const appHost = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).host : undefined;
  const route = routeFor(request.headers.get("host"), pathname, appHost);
  if (route.kind === "block") return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  if (route.kind === "site") {
    const url = request.nextUrl.clone();
    url.pathname = route.rewrite;
    return NextResponse.rewrite(url);
  }
```

  - replace `config.matcher` with `["/((?!_next/static|_next/image|favicon.ico).*)"]` (the existing `isProtected` check keeps owner auth limited to the same paths).

- [ ] **Step 8: Verify** — `npm test` all pass; `npx tsc --noEmit` 0; `npx eslint src/lib/site-domains.ts src/middleware.ts` 0 errors. Dev on 3100: `curl -s -o /dev/null -w "%{http_code}" localhost:3100/` → 200; `/site-host/acme.com` → 404; `curl -H "Host: acme.com" localhost:3100/` → 404 (route file not built yet: Next 404 is acceptable here); `/dashboard` unauthenticated → 307 to sign-in.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261201_site_domains.sql src/lib/site-domains.ts src/lib/site-domains.test.ts src/middleware.ts
git commit -m "Sites 3b: schema, host routing to client sites, domain helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Serving live sites (pages, robots, sitemap, llms)

**Files:**
- Create: `src/lib/site-live-html.ts`, `src/lib/site-live-html.test.ts`
- Create: `src/app/site-host/[host]/[[...path]]/route.ts` (GET; POST added in Task 3)
- Modify: `src/lib/site-store.ts` (add `getLiveSiteByHost`, `getVersionMeta`)
- Modify: `src/app/site-preview/[token]/raw/[[...path]]/route.ts` (preview form note)

**Interfaces:**
- Consumes: Task 1 `siteHostFor` (not needed here), DB columns from Task 1.
- Produces (site-live-html.ts): `LIVE_CSP: string`; `liveHtml(html: string, o: { host: string; page: string; appOrigin: string; sent?: "ok" | "error" }): string`; `robotsTxt(host: string): string`; `sitemapXml(host: string, paths: string[]): string`; `llmsTxt(o: { name: string; tagline: string; host: string; pages: { path: string; title: string }[] }): string`; `previewFormNote(html: string): string`.
- Produces (site-store.ts): `getLiveSiteByHost(host: string, base: string): Promise<{ slug: string; liveVersion: number; canonicalHost: string; redirectTo?: string } | null>`; `getVersionMeta(slug: string, version: number): Promise<{ name: string; tagline: string; pages: { path: string; title: string }[] } | null>`.

- [ ] **Step 1: Write the failing test** `src/lib/site-live-html.test.ts`

```ts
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
  assert.equal(LIVE_CSP, "default-src 'none'; script-src 'self' 'unsafe-inline' https://jontri.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://jontri.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
});
```

- [ ] **Step 2: Run it** — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/site-live-html.ts`

```ts
/** Turns a stored site page into the public live page, plus robots/sitemap/llms. Pure — no imports. */

export const LIVE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline' https://jontri.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://jontri.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const NOTE = "margin:0 0 16px;padding:12px 16px;border-radius:10px;font:600 15px/1.5 system-ui,sans-serif;";

export function liveHtml(html: string, o: { host: string; page: string; appOrigin: string; sent?: "ok" | "error" }): string {
  const url = `https://${o.host}${o.page === "/" ? "/" : o.page}`;
  const trap =
    `<input type="hidden" name="page" value="${esc(o.page)}">` +
    `<div aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden"><label>Leave this empty<input type="text" name="company_website" tabindex="-1" autocomplete="off"></label></div>`;
  let out = html.replace(/<form\b[^>]*>/gi, `<form action="/_jontri/contact" method="post">${trap}`);
  out = out.replace(/src="[^"]*\/api\/chatbot\?/g, `src="${o.appOrigin}/api/chatbot?`);
  out = out.replace(/<\/head>/i, `<link rel="canonical" href="${esc(url)}"></head>`);
  if (o.sent === "ok") out = out.replace(/<main\b[^>]*>/i, (m) => `${m}<div role="status" class="container" style="${NOTE}background:#e8fbf6;color:#0b4d40">Thanks! Your message was sent. We'll be in touch soon.</div>`);
  if (o.sent === "error") out = out.replace(/<main\b[^>]*>/i, (m) => `${m}<div role="alert" class="container" style="${NOTE}background:#fff1ee;color:#8f3328">Please add a message or a way to reach you, then send again.</div>`);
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
```

- [ ] **Step 4: Run it** — Expected: PASS (6 tests).

- [ ] **Step 5: Store lookups** — append to `src/lib/site-store.ts`:

```ts
type LiveRow = { slug: string; live_version: number | null; subdomain: string | null; domain: string | null; domain_status: string | null; domain_live_at: string | null };
const LIVE_COLS = "slug, live_version, subdomain, domain, domain_status, domain_live_at";

/** The live site for a public host. Subdomains forward to the client's own domain once it is live there. */
export async function getLiveSiteByHost(host: string, base: string): Promise<{ slug: string; liveVersion: number; canonicalHost: string; redirectTo?: string } | null> {
  const sb = getSupabaseAdmin();
  const h = host.toLowerCase();
  let row: LiveRow | null = null;
  if (base && h.endsWith(`.${base}`)) {
    const sub = h.slice(0, -(base.length + 1));
    if (!sub || sub.includes(".")) return null;
    row = ((await sb.from("sites").select(LIVE_COLS).eq("subdomain", sub).maybeSingle()).data as LiveRow | null) || null;
    if (!row || row.live_version === null) return null;
    if (row.domain && row.domain_status === "verified" && row.domain_live_at) return { slug: row.slug, liveVersion: row.live_version, canonicalHost: row.domain, redirectTo: `https://${row.domain}` };
    return { slug: row.slug, liveVersion: row.live_version, canonicalHost: h };
  }
  const apex = h.replace(/^www\./, "");
  row = ((await sb.from("sites").select(LIVE_COLS).eq("domain", apex).maybeSingle()).data as LiveRow | null) || null;
  if (!row || row.live_version === null || row.domain_status !== "verified") return null;
  if (h !== apex) return { slug: row.slug, liveVersion: row.live_version, canonicalHost: apex, redirectTo: `https://${apex}` };
  return { slug: row.slug, liveVersion: row.live_version, canonicalHost: apex };
}

export async function getVersionMeta(slug: string, version: number): Promise<{ name: string; tagline: string; pages: { path: string; title: string }[] } | null> {
  const sb = getSupabaseAdmin();
  const [{ data: v }, { data: c }] = await Promise.all([
    sb.from("site_versions").select("plan, pages").eq("slug", slug).eq("version", version).maybeSingle(),
    sb.from("clients").select("name").eq("slug", slug).maybeSingle(),
  ]);
  if (!v) return null;
  const pages = ((v.pages || []) as { path: string; title: string }[]).map((p) => ({ path: p.path, title: p.title }));
  const tagline = typeof (v.plan as { tagline?: unknown })?.tagline === "string" ? (v.plan as { tagline: string }).tagline : "";
  return { name: (c?.name as string) || slug, tagline, pages };
}
```

- [ ] **Step 6: Create the route** `src/app/site-host/[host]/[[...path]]/route.ts`

```ts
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

// Public client website (rewritten here by middleware for non-Jontri hosts).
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
    if (p === "/sitemap.xml") return new NextResponse(sitemapXml(site.canonicalHost, meta.pages.map((x) => x.path)), { headers: { ...head, ...cache, "Content-Type": "application/xml; charset=utf-8" } });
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
```

- [ ] **Step 7: Preview form note** — in `src/app/site-preview/[token]/raw/[[...path]]/route.ts` import `previewFormNote` from `@/lib/site-live-html` and wrap: `const html = previewFormNote(page.html.replace(…existing link rewrite…))`.

- [ ] **Step 8: Verify on localhost** — dev on 3100. Using Supabase MCP `execute_sql`, temporarily make the test site live on a fake domain: `update sites set domain='acme-test.example', domain_status='verified', live_version=approved_version where slug='jontri-voice-test'` (record the previous values first: `select domain, domain_status, live_version from sites where slug='jontri-voice-test'`). Then:
  - `curl -s -H "Host: acme-test.example" localhost:3100/ -D - -o /tmp/h.html | grep -iE "^(HTTP|x-jontri-site|content-security)"` → 200, `X-Jontri-Site: jontri-voice-test`, CSP present;
  - `curl -s -H "Host: www.acme-test.example" -o /dev/null -w "%{http_code} %{redirect_url}" localhost:3100/about` → `301 https://acme-test.example/about`;
  - `/robots.txt`, `/sitemap.xml`, `/llms.txt` → 200 with the host in them;
  - `curl -H "Host: nobody.example" localhost:3100/` → 404; `curl localhost:3100/site-host/acme-test.example` → 404;
  - `GET /_jontri/contact` with the Host header → 405.
  Leave the test values in place for Task 3; Task 8 restores them.

- [ ] **Step 9: Commit**

```bash
git add src/lib/site-live-html.ts src/lib/site-live-html.test.ts src/lib/site-store.ts "src/app/site-host/[host]/[[...path]]/route.ts" "src/app/site-preview/[token]/raw/[[...path]]/route.ts"
git commit -m "Sites 3b: serve live sites per host with robots, sitemap and llms.txt

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Contact form

**Files:**
- Create: `src/lib/site-leads.ts`, `src/lib/site-leads.test.ts`
- Modify: `src/app/site-host/[host]/[[...path]]/route.ts` (add POST)
- Modify: `src/lib/lifecycle-emails.ts` (+ `clientSiteLeadEmail`), `src/lib/lifecycle-emails.test.ts`

**Interfaces:**
- Produces: `type Lead = { name: string; email: string; phone: string; message: string; extra: Record<string, string> }`; `parseLead(fields: Record<string, string>): { ok: true; lead: Lead } | { ok: false; spam: boolean; error: string }`; `safePagePath(v: unknown): string`; `clientSiteLeadEmail(p: { business: string; lead: Lead; host: string }): { subject: string; html: string }`.

- [ ] **Step 1: Write the failing test** `src/lib/site-leads.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLead, safePagePath } from "./site-leads.ts";

test("parseLead recognises fields by name and keeps the rest as extra", () => {
  const r = parseLead({ "Full Name": "Jane Doe", "your-email": "jane@x.com", Tel: "720-555-0100", "How can we help?": "Leaky pipe", service: "Drains", page: "/contact", company_website: "" });
  assert.deepEqual(r, { ok: true, lead: { name: "Jane Doe", email: "jane@x.com", phone: "720-555-0100", message: "Leaky pipe", extra: { service: "Drains" } } });
});

test("parseLead joins first and last names and multiple message fields", () => {
  const r = parseLead({ first_name: "Jane", last_name: "Doe", message: "Hi", details: "Tuesday works", email: "j@x.co" });
  assert.equal(r.ok && r.lead.name, "Jane Doe");
  assert.equal(r.ok && r.lead.message, "Hi\n\nTuesday works");
});

test("parseLead: honeypot is spam; nothing to reply to is an error; bad email kept as extra", () => {
  assert.deepEqual(parseLead({ message: "buy", company_website: "http://spam" }), { ok: false, spam: true, error: "spam" });
  const none = parseLead({ name: "Jane" });
  assert.equal(none.ok, false);
  assert.equal(!none.ok && none.spam, false);
  const bad = parseLead({ email: "not-an-email", message: "Call me" });
  assert.equal(bad.ok && bad.lead.email, "");
  assert.equal(bad.ok && bad.lead.extra.email_given, "not-an-email");
});

test("parseLead caps sizes and extra keys", () => {
  const fields: Record<string, string> = { message: "x".repeat(9000) };
  for (let i = 0; i < 20; i++) fields[`q${i}`] = "y".repeat(900);
  const r = parseLead(fields);
  assert.equal(r.ok && r.lead.message.length, 5000);
  assert.equal(r.ok && Object.keys(r.lead.extra).length, 10);
  assert.equal(r.ok && r.lead.extra.q0.length, 500);
});

test("safePagePath only allows same-site paths", () => {
  assert.equal(safePagePath("/contact"), "/contact");
  assert.equal(safePagePath("/services/drain-cleaning"), "/services/drain-cleaning");
  for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "contact", "", null, "/a?x=1", "/a#b", "/" + "a".repeat(300)]) assert.equal(safePagePath(bad), "/", String(bad));
});
```

- [ ] **Step 2: Run it** — Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/site-leads.ts`

```ts
/** Contact-form messages from live client websites. Pure — no imports. */
export type Lead = { name: string; email: string; phone: string; message: string; extra: Record<string, string> };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SKIP = new Set(["page", "company_website"]);

export function parseLead(fields: Record<string, string>): { ok: true; lead: Lead } | { ok: false; spam: boolean; error: string } {
  if ((fields.company_website || "").trim()) return { ok: false, spam: true, error: "spam" };
  let first = "", last = "", name = "", email = "", phone = "";
  const message: string[] = [];
  const extra: Record<string, string> = {};
  for (const [k, raw] of Object.entries(fields)) {
    if (SKIP.has(k)) continue;
    const v = String(raw ?? "").trim();
    if (!v) continue;
    const key = k.toLowerCase();
    if (/e-?mail/.test(key)) {
      if (EMAIL.test(v) && v.length <= 254) email = v;
      else extra.email_given = v.slice(0, 500);
    } else if (/phone|tel\b|^tel|mobile|cell/.test(key)) phone = v.slice(0, 40);
    else if (/first/.test(key)) first = v;
    else if (/last|surname/.test(key)) last = v;
    else if (/name/.test(key)) name = v;
    else if (/message|comment|detail|question|inquiry|enquiry|note|help|project|description/.test(key)) message.push(v);
    else if (Object.keys(extra).length < 10) extra[k.slice(0, 60)] = v.slice(0, 500);
  }
  const lead: Lead = { name: (name || [first, last].filter(Boolean).join(" ")).slice(0, 200), email, phone, message: message.join("\n\n").slice(0, 5000), extra };
  if (!lead.message && !lead.email && !lead.phone) return { ok: false, spam: false, error: "Please add a message or a way to reach you." };
  return { ok: true, lead };
}

/** Where to send the visitor back to: a path on the same site, never another host. */
export function safePagePath(v: unknown): string {
  if (typeof v !== "string" || v.length > 200) return "/";
  return /^\/(?![/\\])[a-z0-9\-/]*$/i.test(v) ? v : "/";
}
```

- [ ] **Step 4: Run it** — Expected: PASS (5 tests).

- [ ] **Step 5: Email template** — in `src/lib/lifecycle-emails.ts` add (and `import type { Lead } from "./site-leads";` at top):

```ts
export function clientSiteLeadEmail(p: { business: string; lead: Lead; host: string }) {
  const row = (label: string, v: string) => (v ? `<p style="margin:0 0 6px"><strong>${esc(label)}:</strong> ${esc(v)}</p>` : "");
  const extra = Object.entries(p.lead.extra).map(([k, v]) => row(k, v)).join("");
  return {
    subject: subj(`New message from your website${p.lead.name ? `: ${p.lead.name}` : ""}`),
    html: shell(
      "New message from your website",
      `${row("Name", p.lead.name)}${row("Email", p.lead.email)}${row("Phone", p.lead.phone)}${extra}
${p.lead.message ? `<blockquote style="border-left:3px solid #35e0c2;margin:12px 0;padding:4px 12px;white-space:pre-wrap">${esc(p.lead.message)}</blockquote>` : ""}
<p style="color:#7a756d">Sent from the contact form on ${esc(p.host)}.${p.lead.email ? " Reply to this email to answer them directly." : ""}</p>`,
    ),
  };
}
```

Add to `src/lib/lifecycle-emails.test.ts`:

```ts
test("clientSiteLeadEmail escapes visitor input", () => {
  const e = clientSiteLeadEmail({ business: "Acme", host: "acme.com", lead: { name: "<b>Jane</b>", email: "j@x.co", phone: "", message: "<script>x</script>", extra: { "<i>k</i>": "v" } } });
  assert.doesNotMatch(e.html, /<script>|<b>Jane|<i>k/);
  assert.match(e.subject, /New message from your website: <b>Jane<\/b>/);
});
```

(import `clientSiteLeadEmail` in that test file's existing import list.)

- [ ] **Step 6: Run** `node --test src/lib/lifecycle-emails.test.ts` — Expected: PASS.

- [ ] **Step 7: POST handler** — add to `src/app/site-host/[host]/[[...path]]/route.ts`:

```ts
import { createHash } from "node:crypto";
import { rateLimit } from "@/lib/ratelimit";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { parseLead, safePagePath } from "@/lib/site-leads";
import { clientSiteLeadEmail } from "@/lib/lifecycle-emails";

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
    .insert({ slug: site.slug, name: r.lead.name || null, email: r.lead.email || null, phone: r.lead.phone || null, message: r.lead.message || null, extra: r.lead.extra, ip_hash: createHash("sha256").update(ip + (process.env.CRON_SECRET || "")).digest("hex") })
    .select("id")
    .single();
  const { data: client } = await sb.from("clients").select("name, contact_email").eq("slug", site.slug).maybeSingle();
  if (row && client?.contact_email) {
    const sent = await sendMail({ to: client.contact_email as string, replyTo: r.lead.email || undefined, ...clientSiteLeadEmail({ business: client.name as string, lead: r.lead, host: site.canonicalHost }) });
    if (sent) await sb.from("site_leads").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
  }
  return back("1");
}
```

- [ ] **Step 8: Verify on localhost** (test site still on `acme-test.example` from Task 2):
  - `curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -H "Host: acme-test.example" -d "name=Test&email=t@example.com&message=Hello&page=/contact" localhost:3100/_jontri/contact` → `303`, Location `/contact?sent=1`;
  - `select name, email, message, emailed_at from site_leads order by id desc limit 1` → the row (emailed_at null locally: Zoho can't send from localhost — expected);
  - honeypot: add `&company_website=x` → 303 and no new row;
  - empty: `-d "name=Only&page=/contact"` → Location `/contact?sent=0`;
  - `-d "message=x&page=//evil.com"` → Location `/?sent=1`;
  - 6th post in an hour → 429.
  - Delete the test leads afterwards with the user (deletes are user-run in the SQL editor); list the ids for them.

- [ ] **Step 9: Commit**

```bash
git add src/lib/site-leads.ts src/lib/site-leads.test.ts src/lib/lifecycle-emails.ts src/lib/lifecycle-emails.test.ts "src/app/site-host/[host]/[[...path]]/route.ts"
git commit -m "Sites 3b: contact form saves the lead and emails the business

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Vercel domains, go-live and emails

**Files:**
- Create: `src/lib/site-live-rules.ts`, `src/lib/site-live-rules.test.ts`
- Create: `src/lib/vercel-domains.ts`
- Create: `src/lib/site-live.ts`
- Modify: `src/lib/lifecycle-emails.ts` (+ live emails; update `ownerSiteApprovedEmail` copy), `src/lib/lifecycle-emails.test.ts`
- Modify: `src/app/api/portal/[token]/website-review/route.ts` (approve → `goLive`)

**Interfaces:**
- Consumes: `subdomainFor` (Task 1).
- Produces (site-live-rules.ts): `type LiveSite = { status: string; approved_version: number | null; live_version: number | null; subdomain: string | null; domain: string | null; domain_status: string | null; live_at: string | null; domain_live_at: string | null }`;
  `goLivePlan(s: LiveSite, base: string): { live: boolean; assignSubdomain: boolean; firstLive: boolean; domainNowLive: boolean; changesLive: boolean }`;
  `liveHost(s: Pick<LiveSite, "subdomain" | "domain" | "domain_status">, base: string): string | null`;
  `domainState(projectDomain: { verified?: boolean; verification?: { type: string; domain: string; value: string; reason?: string }[] } | null, config: { misconfigured?: boolean } | null): { status: "pending" | "verified" | "error"; reason: string; verification: { type: string; domain: string; value: string }[] }`.
- Produces (vercel-domains.ts): `vercelConfigured(): boolean`; `addDomain(domain: string, redirectTo?: string): Promise<{ ok: boolean; error?: string }>`; `checkDomain(domain: string): Promise<{ ok: true; state: ReturnType<typeof domainState> } | { ok: false; error: string }>`; `removeDomain(domain: string): Promise<{ ok: boolean; error?: string }>`.
- Produces (site-live.ts): `goLive(slug: string, origin: string): Promise<{ live: boolean; url?: string }>`.

- [ ] **Step 1: Write the failing test** `src/lib/site-live-rules.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { goLivePlan, liveHost, domainState, type LiveSite } from "./site-live-rules.ts";

const s = (o: Partial<LiveSite>): LiveSite => ({ status: "client_approved", approved_version: 4, live_version: null, subdomain: null, domain: null, domain_status: null, live_at: null, domain_live_at: null, ...o });

test("goLivePlan: needs client approval and somewhere to live", () => {
  assert.equal(goLivePlan(s({ status: "client_review" }), "jontrisites.com").live, false);
  assert.equal(goLivePlan(s({ approved_version: null }), "jontrisites.com").live, false);
  assert.equal(goLivePlan(s({}), "").live, false); // no base domain, no own domain
  assert.equal(goLivePlan(s({ domain: "acme.com", domain_status: "pending" }), "").live, false);
  assert.deepEqual(goLivePlan(s({}), "jontrisites.com"), { live: true, assignSubdomain: true, firstLive: true, domainNowLive: false, changesLive: false });
  assert.deepEqual(goLivePlan(s({ domain: "acme.com", domain_status: "verified" }), ""), { live: true, assignSubdomain: false, firstLive: true, domainNowLive: true, changesLive: false });
});

test("goLivePlan: domain joining later and re-approved changes", () => {
  const live = s({ subdomain: "acme", live_version: 4, live_at: "2026-12-01T00:00:00Z" });
  assert.deepEqual(goLivePlan({ ...live, domain: "acme.com", domain_status: "verified" }, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: true, changesLive: false });
  assert.deepEqual(goLivePlan({ ...live, approved_version: 5 }, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: false, changesLive: true });
  assert.deepEqual(goLivePlan(live, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: false, changesLive: false });
});

test("liveHost prefers a verified own domain", () => {
  assert.equal(liveHost({ subdomain: "acme", domain: "acme.com", domain_status: "verified" }, "jontrisites.com"), "acme.com");
  assert.equal(liveHost({ subdomain: "acme", domain: "acme.com", domain_status: "pending" }, "jontrisites.com"), "acme.jontrisites.com");
  assert.equal(liveHost({ subdomain: "acme", domain: null, domain_status: null }, ""), null);
});

test("domainState reads Vercel's answers", () => {
  assert.equal(domainState(null, null).status, "error");
  const txt = domainState({ verified: false, verification: [{ type: "TXT", domain: "_vercel.acme.com", value: "vc-domain-verify=1" }] }, { misconfigured: true });
  assert.equal(txt.status, "pending");
  assert.match(txt.reason, /TXT/);
  assert.equal(txt.verification.length, 1);
  assert.equal(domainState({ verified: true }, { misconfigured: true }).status, "pending");
  assert.equal(domainState({ verified: true }, null).status, "pending");
  assert.deepEqual(domainState({ verified: true }, { misconfigured: false }), { status: "verified", reason: "", verification: [] });
});
```

- [ ] **Step 2: Run it** — Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/site-live-rules.ts`

```ts
/** When a client website goes live, and where. Pure — no imports. */
export type LiveSite = {
  status: string; approved_version: number | null; live_version: number | null; subdomain: string | null;
  domain: string | null; domain_status: string | null; live_at: string | null; domain_live_at: string | null;
};

export function goLivePlan(s: LiveSite, base: string) {
  const ownReady = s.domain_status === "verified" && Boolean(s.domain);
  const eligible = s.status === "client_approved" && s.approved_version !== null;
  if (!eligible || (!base && !ownReady)) return { live: false, assignSubdomain: false, firstLive: false, domainNowLive: false, changesLive: false };
  const firstLive = s.live_at === null;
  return {
    live: true,
    assignSubdomain: Boolean(base) && !s.subdomain,
    firstLive,
    domainNowLive: ownReady && s.domain_live_at === null,
    changesLive: !firstLive && s.live_version !== s.approved_version,
  };
}

export function liveHost(s: Pick<LiveSite, "subdomain" | "domain" | "domain_status">, base: string): string | null {
  if (s.domain && s.domain_status === "verified") return s.domain;
  if (s.subdomain && base) return `${s.subdomain}.${base}`;
  return null;
}

type Verification = { type: string; domain: string; value: string; reason?: string };

export function domainState(projectDomain: { verified?: boolean; verification?: Verification[] } | null, config: { misconfigured?: boolean } | null) {
  if (!projectDomain) return { status: "error" as const, reason: "This domain isn't connected yet. Remove it and add it again.", verification: [] as Verification[] };
  const verification = (projectDomain.verification || []).map(({ type, domain, value }) => ({ type, domain, value }));
  if (projectDomain.verified === false && verification.length) {
    return { status: "pending" as const, reason: "This domain is used on another Vercel account. Add the TXT record below to prove it's yours.", verification };
  }
  if (!config || config.misconfigured !== false) return { status: "pending" as const, reason: "Your DNS doesn't point to us yet. Changes can take a few hours.", verification };
  return { status: "verified" as const, reason: "", verification: [] as Verification[] };
}
```

- [ ] **Step 4: Run it** — Expected: PASS (4 tests).

- [ ] **Step 5: Vercel client** `src/lib/vercel-domains.ts`

```ts
import { domainState } from "@/lib/site-live-rules";

const API = "https://api.vercel.com";
const env = () => ({ token: process.env.VERCEL_TOKEN || "", project: process.env.VERCEL_PROJECT_ID || "", team: process.env.VERCEL_TEAM_ID || "" });
export const vercelConfigured = () => { const e = env(); return Boolean(e.token && e.project); };

async function call(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const e = env();
  const url = `${API}${path}${path.includes("?") ? "&" : "?"}${e.team ? `teamId=${encodeURIComponent(e.team)}` : ""}`;
  try {
    const r = await fetch(url, { method, headers: { Authorization: `Bearer ${e.token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
    return { ok: r.ok, status: r.status, data: ((await r.json().catch(() => ({}))) || {}) as Record<string, unknown> };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}
const errMsg = (d: Record<string, unknown>) => String(((d.error as Record<string, unknown>) || {}).message || "Vercel didn't accept the domain.");

/** Add a domain to the jontri project (optionally as a redirect to another domain). "Already on this project" is success. */
export async function addDomain(domain: string, redirectTo?: string): Promise<{ ok: boolean; error?: string }> {
  if (!vercelConfigured()) return { ok: false, error: "Domain connection isn't set up yet." };
  const p = env().project;
  const r = await call("POST", `/v10/projects/${p}/domains`, { name: domain, ...(redirectTo ? { redirect: redirectTo, redirectStatusCode: 308 } : {}) });
  if (r.ok) return { ok: true };
  const existing = await call("GET", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}`);
  return existing.ok ? { ok: true } : { ok: false, error: errMsg(r.data) };
}

export async function checkDomain(domain: string) {
  if (!vercelConfigured()) return { ok: false as const, error: "Domain connection isn't set up yet." };
  const p = env().project;
  const pd = await call("GET", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}`);
  if (pd.status === 0) return { ok: false as const, error: "Couldn't check right now." };
  if (pd.ok && pd.data.verified === false) await call("POST", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}/verify`);
  const cfg = await call("GET", `/v6/domains/${encodeURIComponent(domain)}/config`);
  if (cfg.status === 0) return { ok: false as const, error: "Couldn't check right now." };
  return { ok: true as const, state: domainState(pd.ok ? (pd.data as { verified?: boolean; verification?: { type: string; domain: string; value: string }[] }) : null, cfg.ok ? (cfg.data as { misconfigured?: boolean }) : null) };
}

export async function removeDomain(domain: string): Promise<{ ok: boolean; error?: string }> {
  if (!vercelConfigured()) return { ok: false, error: "Domain connection isn't set up yet." };
  const r = await call("DELETE", `/v9/projects/${env().project}/domains/${encodeURIComponent(domain)}`);
  return r.ok || r.status === 404 ? { ok: true } : { ok: false, error: errMsg(r.data) };
}
```

- [ ] **Step 6: Emails** — in `src/lib/lifecycle-emails.ts`, change `ownerSiteApprovedEmail` body to `<p>It goes live automatically${"…"}</p>` exactly: `"<p>It goes live automatically. You'll get a note with the link.</p>"`, and add:

```ts
export function clientSiteLiveEmail(p: { contactName: string; business: string; url: string; onSubdomain: boolean; portalUrl: string }) {
  return {
    subject: subj(`Your new website is live: ${p.url.replace(/^https:\/\//, "")}`),
    html: shell("Your website is live", `<p>Hi ${esc(p.contactName || "there")},</p>
<p>${esc(p.business)}'s new website is live at <a href="${esc(p.url)}">${esc(p.url.replace(/^https:\/\//, ""))}</a>. Messages from its contact form come straight to this email address.</p>
${p.onSubdomain ? "<p>Want it on your own domain? Open your portal and use <strong>Connect your domain</strong>. It takes two DNS records.</p>" : ""}
${button(p.portalUrl, "Open your portal")}`),
  };
}

export function clientDomainConnectedEmail(p: { business: string; url: string; portalUrl: string }) {
  return { subject: subj(`Your domain is connected: ${p.url.replace(/^https:\/\//, "")}`), html: shell("Your domain is connected", `<p>${esc(p.business)}'s website now shows at <a href="${esc(p.url)}">${esc(p.url.replace(/^https:\/\//, ""))}</a>. Any old Jontri link forwards there automatically.</p>
${button(p.portalUrl, "Open your portal")}`) };
}

export function clientSiteChangesLiveEmail(p: { business: string; url: string }) {
  return { subject: subj("Your website changes are live"), html: shell("Your changes are live", `<p>The changes you approved for ${esc(p.business)} are now on <a href="${esc(p.url)}">${esc(p.url.replace(/^https:\/\//, ""))}</a>.</p>`) };
}

export function clientDnsNudgeEmail(p: { business: string; domain: string; portalUrl: string }) {
  return { subject: subj(`One step left to put ${p.domain} live`), html: shell("Your domain is almost connected", `<p>We're still waiting for ${esc(p.domain)}'s DNS to point to your new ${esc(p.business)} website. Open your portal for the two records to add. Your registrar's help page or support line can add them for you in a few minutes.</p>
${button(p.portalUrl, "See the DNS records")}`) };
}

export function ownerSiteLiveEmail(p: { business: string; url: string; kind: "live" | "domain" | "changes" }) {
  const what = { live: "is live", domain: "is live on their own domain", changes: "changes are live" }[p.kind];
  return { subject: subj(`${p.business}'s website ${what}`), html: shell(`${esc(p.business)}'s website ${what}`, `<p><a href="${esc(p.url)}">${esc(p.url)}</a></p>`) };
}
```

Add a test to `lifecycle-emails.test.ts`:

```ts
test("live emails mention the address and escape names", () => {
  const e = clientSiteLiveEmail({ contactName: "<x>", business: "Acme & Co", url: "https://acme.jontrisites.com", onSubdomain: true, portalUrl: "https://jontri.com/p/t" });
  assert.match(e.subject, /acme\.jontrisites\.com/);
  assert.match(e.html, /Connect your domain/);
  assert.doesNotMatch(e.html, /<x>/);
  assert.doesNotMatch(clientSiteLiveEmail({ contactName: "", business: "A", url: "https://acme.com", onSubdomain: false, portalUrl: "u" }).html, /Connect your domain/);
});
```

- [ ] **Step 7: `goLive`** `src/lib/site-live.ts`

```ts
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { goLivePlan, liveHost, type LiveSite } from "@/lib/site-live-rules";
import { subdomainFor } from "@/lib/site-domains";
import { addDomain } from "@/lib/vercel-domains";
import { clientSiteLiveEmail, clientDomainConnectedEmail, clientSiteChangesLiveEmail, ownerSiteLiveEmail } from "@/lib/lifecycle-emails";

const COLS = "status, approved_version, live_version, subdomain, domain, domain_status, live_at, domain_live_at";

/** Put the client-approved version live (subdomain and/or own domain). Safe to call repeatedly or concurrently. */
export async function goLive(slug: string, origin: string): Promise<{ live: boolean; url?: string }> {
  const sb = getSupabaseAdmin();
  const base = (process.env.SITES_BASE_DOMAIN || "").trim().toLowerCase();
  const { data: row } = await sb.from("sites").select(COLS).eq("slug", slug).maybeSingle();
  const { data: client } = await sb.from("clients").select("name, contact_name, contact_email, portal_token").eq("slug", slug).maybeSingle();
  if (!row || !client) return { live: false };
  let site = row as LiveSite;
  const plan = goLivePlan(site, base);
  if (!plan.live) return { live: false };

  if (plan.assignSubdomain) {
    const { data: taken } = await sb.from("sites").select("subdomain").not("subdomain", "is", null);
    const sub = subdomainFor(client.name as string, (taken || []).map((t) => t.subdomain as string));
    await sb.from("sites").update({ subdomain: sub }).eq("slug", slug).is("subdomain", null);
    const { data: fresh } = await sb.from("sites").select(COLS).eq("slug", slug).maybeSingle();
    site = (fresh || site) as LiveSite;
    if (site.subdomain) await addDomain(`${site.subdomain}.${base}`);
  }

  const now = new Date().toISOString();
  // Conditional on what we read: of two concurrent callers, only one changes the row and sends emails.
  let q = sb.from("sites").update({
    live_version: site.approved_version,
    ...(plan.firstLive ? { live_at: now } : {}),
    ...(plan.domainNowLive ? { domain_live_at: now } : {}),
    updated_at: now,
  }).eq("slug", slug);
  q = site.live_version === null ? q.is("live_version", null) : q.eq("live_version", site.live_version);
  q = site.domain_live_at === null ? q.is("domain_live_at", null) : q;
  const { data: changed } = await q.select("slug");
  const host = liveHost(site, base);
  const url = host ? `https://${host}` : undefined;
  if (!changed?.length || !url) return { live: Boolean(url), url };

  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const portal = portalUrl(origin, client.portal_token as string);
  const to = client.contact_email as string | null;
  const business = client.name as string;
  if (plan.firstLive) {
    if (to) await sendMail({ to, ...clientSiteLiveEmail({ contactName: (client.contact_name as string) || "", business, url, onSubdomain: !plan.domainNowLive, portalUrl: portal }) });
    if (owner) await sendMail({ to: owner, ...ownerSiteLiveEmail({ business, url, kind: plan.domainNowLive ? "domain" : "live" }) });
  } else if (plan.domainNowLive) {
    if (to) await sendMail({ to, ...clientDomainConnectedEmail({ business, url, portalUrl: portal }) });
    if (owner) await sendMail({ to: owner, ...ownerSiteLiveEmail({ business, url, kind: "domain" }) });
  } else if (plan.changesLive) {
    if (to) await sendMail({ to, ...clientSiteChangesLiveEmail({ business, url }) });
    if (owner) await sendMail({ to: owner, ...ownerSiteLiveEmail({ business, url, kind: "changes" }) });
  }
  return { live: true, url };
}
```

Note for implementer: when only the domain transitions (`live_version` unchanged) the conditional `.eq("live_version", …)` still matches and `.is("domain_live_at", null)` guards the email; when only changes go live, `domain_live_at` is not null and the `live_version` guard protects it.

- [ ] **Step 8: Approve → go live** — in `src/app/api/portal/[token]/website-review/route.ts`, import `goLive` from `@/lib/site-live`; in the approve branch after the update and owner email add `after(() => goLive(client.slug, origin).then(() => undefined));`.
  Concurrency check (Review Focus 4): with the test site at `status=client_approved, live_version=null, live_at=null` and a fake verified domain, run two `goLive` calls at once from a scratch script (`npx tsx` with env loaded) → exactly one returns a `changed` row (log it), and `live_at` is set once. Restore the test site values afterwards (Task 8 lists them).

- [ ] **Step 9: Verify** — `npm test` all pass; `npx tsc --noEmit` 0; eslint on changed files 0 errors.

- [ ] **Step 10: Commit**

```bash
git add src/lib/site-live-rules.ts src/lib/site-live-rules.test.ts src/lib/vercel-domains.ts src/lib/site-live.ts src/lib/lifecycle-emails.ts src/lib/lifecycle-emails.test.ts "src/app/api/portal/[token]/website-review/route.ts"
git commit -m "Sites 3b: go-live on subdomain or own domain, Vercel domain API, live emails

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Connect-your-domain (portal + owner) and website messages

**Files:**
- Create: `src/lib/site-domain-actions.ts` (server: connect/check/remove/view)
- Create: `src/app/api/portal/[token]/domain/route.ts` (POST connect, DELETE remove), `src/app/api/portal/[token]/domain/check/route.ts` (POST)
- Create: `src/app/api/clients/[slug]/domain/route.ts` (GET view + leads, POST connect, DELETE remove), `src/app/api/clients/[slug]/domain/check/route.ts` (POST)
- Create: `src/components/app/DomainCard.tsx`
- Create: `src/app/dashboard/_components/clients/SitePanel.tsx`
- Modify: `src/app/dashboard/_components/clients/ClientDetail.tsx` (render `SitePanel` when the client has a website service)
- Modify: `src/app/p/[token]/page.tsx` (load site view + leads), `src/app/p/[token]/PortalView.tsx`, `src/app/p/[token]/sections/CrewSection.tsx` (DomainCard in the website card)

**Interfaces:**
- Consumes: `normalizeDomain`, `dnsRecords` (Task 1), `addDomain`, `checkDomain`, `removeDomain` (Task 4), `goLive` (Task 4), `liveHost` (Task 4).
- Produces: `type DomainView = { siteStatus: string; liveUrl: string | null; domain: string | null; status: "pending" | "verified" | "error" | null; reason: string; records: { type: string; name: string; value: string }[]; domainLive: boolean }`;
  `siteDomainView(slug: string): Promise<DomainView | null>`; `connectDomain(slug: string, input: string, o: { owner: boolean; origin: string }): Promise<{ ok: true; view: DomainView } | { ok: false; status: number; error: string }>`; `checkSiteDomain(slug: string, origin: string): Promise<DomainView | null>`; `removeSiteDomain(slug: string, o: { owner: boolean }): Promise<{ ok: true; view: DomainView } | { ok: false; status: number; error: string }>`;
  `DomainCard({ view, base, canChange }: { view: DomainView; base: string; canChange: boolean })` where `base` is the API base URL (`/api/portal/<token>/domain` or `/api/clients/<slug>/domain`).

- [ ] **Step 1: Server actions** `src/lib/site-domain-actions.ts`

```ts
import { getSupabaseAdmin } from "@/lib/supabase";
import { normalizeDomain, dnsRecords } from "@/lib/site-domains";
import { liveHost } from "@/lib/site-live-rules";
import { addDomain, checkDomain, removeDomain } from "@/lib/vercel-domains";
import { goLive } from "@/lib/site-live";

export type DomainView = {
  siteStatus: string; liveUrl: string | null; domain: string | null; status: "pending" | "verified" | "error" | null;
  reason: string; records: { type: string; name: string; value: string }[]; domainLive: boolean;
};
const COLS = "status, live_version, subdomain, domain, domain_status, domain_error, domain_live_at";
const base = () => (process.env.SITES_BASE_DOMAIN || "").trim().toLowerCase();
type Row = { status: string; live_version: number | null; subdomain: string | null; domain: string | null; domain_status: "pending" | "verified" | "error" | null; domain_error: string | null; domain_live_at: string | null };

function toView(r: Row, verification: { type: string; domain: string; value: string }[] = []): DomainView {
  const host = r.live_version !== null ? liveHost(r, base()) : null;
  return {
    siteStatus: r.status, liveUrl: host ? `https://${host}` : null, domain: r.domain, status: r.domain_status,
    reason: r.domain_error || "", records: r.domain ? dnsRecords(r.domain, verification) : [], domainLive: Boolean(r.domain_live_at),
  };
}
async function load(slug: string): Promise<Row | null> {
  const { data } = await getSupabaseAdmin().from("sites").select(COLS).eq("slug", slug).maybeSingle();
  return (data as Row | null) || null;
}

export async function siteDomainView(slug: string): Promise<DomainView | null> {
  const r = await load(slug);
  return r ? toView(r) : null;
}

export async function checkSiteDomain(slug: string, origin: string): Promise<DomainView | null> {
  const r = await load(slug);
  if (!r?.domain) return r ? toView(r) : null;
  const res = await checkDomain(r.domain);
  const now = new Date().toISOString();
  if (!res.ok) {
    await getSupabaseAdmin().from("sites").update({ domain_error: res.error, domain_checked_at: now }).eq("slug", slug);
    return toView({ ...r, domain_error: res.error });
  }
  const status = r.domain_status === "verified" && res.state.status !== "verified" && r.domain_live_at ? "verified" : res.state.status;
  await getSupabaseAdmin().from("sites").update({ domain_status: status, domain_error: res.state.reason || null, domain_checked_at: now }).eq("slug", slug);
  if (status === "verified") await goLive(slug, origin);
  const fresh = await load(slug);
  return fresh ? toView(fresh, res.state.verification) : null;
}

export async function connectDomain(slug: string, input: string, o: { owner: boolean; origin: string }) {
  const r = await load(slug);
  if (!r) return { ok: false as const, status: 404, error: "No website yet." };
  if (!o.owner && r.status !== "client_approved") return { ok: false as const, status: 409, error: "Approve your website first, then connect your domain." };
  if (!o.owner && r.domain_live_at) return { ok: false as const, status: 409, error: "Your domain is live. Reply to any Jontri email to change it." };
  const n = normalizeDomain(input, base());
  if (!n.ok) return { ok: false as const, status: 400, error: n.error };
  const sb = getSupabaseAdmin();
  const { data: other } = await sb.from("sites").select("slug").eq("domain", n.domain).neq("slug", slug).maybeSingle();
  if (other) return { ok: false as const, status: 409, error: "That domain is already connected to another Jontri website." };
  if (r.domain && r.domain !== n.domain) await Promise.all([removeDomain(r.domain), removeDomain(`www.${r.domain}`)]);
  const added = await addDomain(n.domain);
  if (added.ok) await addDomain(`www.${n.domain}`, n.domain);
  await sb.from("sites").update({
    domain: n.domain, domain_status: "pending", domain_error: added.ok ? null : added.error || "Couldn't add the domain right now.",
    domain_added_at: new Date().toISOString(), domain_live_at: null, nudged_at: null,
  }).eq("slug", slug);
  const view = added.ok ? await checkSiteDomain(slug, o.origin) : await siteDomainView(slug);
  return { ok: true as const, view: view as DomainView };
}

export async function removeSiteDomain(slug: string, o: { owner: boolean }) {
  const r = await load(slug);
  if (!r?.domain) return { ok: false as const, status: 404, error: "No domain to remove." };
  if (!o.owner && r.domain_live_at) return { ok: false as const, status: 409, error: "Your domain is live. Reply to any Jontri email to change it." };
  await Promise.all([removeDomain(r.domain), removeDomain(`www.${r.domain}`)]);
  await getSupabaseAdmin().from("sites").update({ domain: null, domain_status: null, domain_error: null, domain_added_at: null, domain_checked_at: null, domain_live_at: null, nudged_at: null }).eq("slug", slug);
  return { ok: true as const, view: (await siteDomainView(slug)) as DomainView };
}
```

- [ ] **Step 2: Portal routes** — `src/app/api/portal/[token]/domain/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { connectDomain, removeSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;

async function slugFor(token: string): Promise<string | null> {
  if (!isPortalTokenFormat(token)) return null;
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("portal_token", token).maybeSingle();
  return (data?.slug as string) || null;
}

// POST /api/portal/<token>/domain {domain} — client connects their own domain.
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const slug = await slugFor((await params).token);
  if (!slug) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  const r = await connectDomain(slug, String(body?.domain || ""), { owner: false, origin: process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}

// DELETE — client removes a domain that isn't live yet.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const slug = await slugFor((await params).token);
  if (!slug) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const r = await removeSiteDomain(slug, { owner: false });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}
```

`src/app/api/portal/[token]/domain/check/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { checkSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;

// POST /api/portal/<token>/domain/check — "Check now" (once per 10 seconds).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 1, windowMs: 10_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data } = await getSupabaseAdmin().from("clients").select("slug").eq("portal_token", token).maybeSingle();
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const view = await checkSiteDomain(data.slug as string, process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin);
  return view ? NextResponse.json({ view }) : NextResponse.json({ error: "No website yet." }, { status: 404 });
}
```

- [ ] **Step 3: Owner routes** (protected by middleware under `/api/clients`) — `src/app/api/clients/[slug]/domain/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { connectDomain, removeSiteDomain, siteDomainView } from "@/lib/site-domain-actions";

export const maxDuration = 60;
const origin = (r: NextRequest) => process.env.NEXT_PUBLIC_SITE_URL || r.nextUrl.origin;

// GET — domain view plus the latest website messages for the client detail panel.
export async function GET(_r: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const view = await siteDomainView(slug);
  const { data: leads } = await getSupabaseAdmin().from("site_leads").select("id, name, email, phone, message, created_at").eq("slug", slug).order("created_at", { ascending: false }).limit(20);
  return NextResponse.json({ view, leads: leads || [] });
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const body = await request.json().catch(() => ({}));
  const r = await connectDomain((await params).slug, String(body?.domain || ""), { owner: true, origin: origin(request) });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}
export async function DELETE(_r: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const r = await removeSiteDomain((await params).slug, { owner: true });
  return r.ok ? NextResponse.json({ view: r.view }) : NextResponse.json({ error: r.error }, { status: r.status });
}
```

`src/app/api/clients/[slug]/domain/check/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { checkSiteDomain } from "@/lib/site-domain-actions";

export const maxDuration = 60;
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const view = await checkSiteDomain((await params).slug, process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin);
  return view ? NextResponse.json({ view }) : NextResponse.json({ error: "No website yet." }, { status: 404 });
}
```

- [ ] **Step 4: Invoke the `ui-ux-pro-max` skill** (CLAUDE.md) for "domain connection card: input, DNS records table with copy buttons, status chip, registrar help accordions; dark app theme".

- [ ] **Step 5: `DomainCard`** `src/components/app/DomainCard.tsx`

```tsx
"use client";

import { useState } from "react";
import { LuCopy, LuCheck, LuExternalLink, LuChevronDown } from "react-icons/lu";
import { appCard, appPrimaryBtn, appGhostBtn, appInput, StatusPill, focusRing } from "@/components/app/ui";
import type { DomainView } from "@/lib/site-domain-actions";

const HELP: [string, string][] = [
  ["GoDaddy", "My Products → your domain → DNS → Add New Record. Delete any existing A record for @ first."],
  ["Namecheap", "Domain List → Manage → Advanced DNS → Add New Record. Remove the parking-page records."],
  ["Squarespace / Google Domains", "Domains → your domain → DNS → Custom records → Add record."],
  ["Cloudflare", "DNS → Records → Add record. Set Proxy status to DNS only (grey cloud), or it won't connect."],
];

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={`Copy ${text}`} onClick={() => { navigator.clipboard.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500); }); }}
      className={`inline-flex h-11 w-11 flex-shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-secondary hover:bg-white/[.06] hover:text-text-primary active:scale-95 ${focusRing}`}>
      {done ? <LuCheck size={16} className="text-accent" /> : <LuCopy size={16} />}
    </button>
  );
}

/** Connect your domain: type it, copy the DNS records, check. Used by the portal (client) and the client detail panel (owner). */
export function DomainCard({ view: initial, base, canChange }: { view: DomainView; base: string; canChange: boolean }) {
  const [view, setView] = useState(initial);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"" | "connect" | "check" | "remove">("");
  const [msg, setMsg] = useState("");

  async function go(kind: "connect" | "check" | "remove") {
    setBusy(kind);
    setMsg("");
    try {
      const res = await fetch(kind === "check" ? `${base}/check` : base, {
        method: kind === "remove" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: kind === "connect" ? JSON.stringify({ domain: input }) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) setMsg("Give it a few seconds, then check again.");
      else if (!res.ok) setMsg(data.error || "Something went wrong. Please try again.");
      else { setView(data.view); setInput(""); }
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  const tone = view.status === "verified" ? "ok" : view.status === "error" ? "flagged" : "waiting";
  const label = view.status === "verified" ? "Connected" : view.status === "error" ? "Problem" : "Waiting for DNS";

  return (
    <section aria-labelledby="domain-h" className={`${appCard} mt-4 p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="domain-h" className="font-semibold text-text-primary">{view.domain ? "Your domain" : "Connect your domain"}</h3>
        {view.liveUrl && (
          <a href={view.liveUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 rounded text-sm text-accent hover:underline ${focusRing}`}>
            {view.liveUrl.replace(/^https:\/\//, "")} <LuExternalLink size={14} aria-hidden />
          </a>
        )}
      </div>

      {!view.domain ? (
        <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (input.trim()) void go("connect"); }}>
          <label htmlFor="domain-input" className="sr-only">Your domain</label>
          <input id="domain-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="yourbusiness.com" autoComplete="off" spellCheck={false} className={`${appInput} sm:flex-1`} />
          <button type="submit" disabled={Boolean(busy) || !input.trim()} className={appPrimaryBtn}>{busy === "connect" ? "Connecting…" : "Connect"}</button>
        </form>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-text-primary">{view.domain}</span>
            <StatusPill tone={tone}>{label}</StatusPill>
          </div>
          {view.reason && <p className="mt-2 text-sm text-text-secondary" role="status">{view.reason}</p>}
          {view.status !== "verified" && (
            <>
              <p className="mt-4 text-sm text-text-secondary">Add these records where you bought your domain. Changes can take a few minutes to a few hours.</p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-sm">
                  <thead><tr className="text-xs uppercase tracking-wide text-text-muted"><th className="py-2 pr-3 font-medium">Type</th><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 font-medium">Value</th></tr></thead>
                  <tbody>
                    {view.records.map((r) => (
                      <tr key={`${r.type}-${r.name}`} className="border-t border-white/[.06]">
                        <td className="py-1 pr-3 font-mono text-text-primary">{r.type}</td>
                        <td className="py-1 pr-3 font-mono text-text-primary">{r.name}</td>
                        <td className="py-1"><span className="flex items-center gap-1"><span className="break-all font-mono text-text-primary">{r.value}</span><Copy text={r.value} /></span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 space-y-1">
                {HELP.map(([who, how]) => (
                  <details key={who} className="group rounded-lg bg-white/[.02] px-3">
                    <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between text-sm text-text-secondary hover:text-text-primary ${focusRing}`}>
                      {who} <LuChevronDown size={16} aria-hidden className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <p className="pb-3 text-sm text-text-secondary">{how}</p>
                  </details>
                ))}
              </div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {view.status !== "verified" && <button type="button" onClick={() => go("check")} disabled={Boolean(busy)} className={appPrimaryBtn}>{busy === "check" ? "Checking…" : "Check now"}</button>}
            {(canChange || !view.domainLive) && <button type="button" onClick={() => go("remove")} disabled={Boolean(busy)} className={appGhostBtn}>{busy === "remove" ? "Removing…" : "Remove domain"}</button>}
          </div>
        </>
      )}
      {msg && <p role="alert" className="mt-3 text-sm text-[var(--app-red)]">{msg}</p>}
    </section>
  );
}
```

- [ ] **Step 6: Portal wiring**
  - `src/app/p/[token]/page.tsx`: add `loadSite(slug)` helper (module-level async, like `loadWeek`) returning `{ domain: DomainView | null; leads: { id: number; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string }[]; leadsThisWeek: number }` using `siteDomainView` and `site_leads` (latest 10, plus a count since 7 days ago). Pass `site={…}` to `PortalView`.
  - `PortalView.tsx`: add prop `site: { domain: DomainView | null; leads: …; leadsThisWeek: number }`; pass `domain={p.site.domain}` and `token` to every `CrewSection` (via `crewProps`); in Live Overview change the stats grid to `grid-cols-1 sm:grid-cols-3` with a third `Stat label="Messages this week" value={p.site.leadsThisWeek}`, and add, when `p.site.leads.length`, an `appCard` section "Messages from your website" listing name/email/phone, a 2-line clamp of the message and `relativeDays`.
  - `CrewSection.tsx`: add optional prop `domain?: DomainView | null`; inside the website card, after `WebsiteReview`, render `{key === "website" && p.domain && (p.domain.siteStatus === "client_approved" || p.domain.liveUrl) && <DomainCard view={p.domain} base={`/api/portal/${p.token}/domain`} canChange={false} />}`.

- [ ] **Step 7: Owner wiring** — `src/app/dashboard/_components/clients/SitePanel.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { DomainCard } from "@/components/app/DomainCard";
import { appCard } from "@/components/app/ui";
import { relativeDays } from "@/lib/app-format";
import type { DomainView } from "@/lib/site-domain-actions";

type Lead = { id: number; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string };

/** Owner view of a client's website: domain connection and contact-form messages. */
export function SitePanel({ slug }: { slug: string }) {
  const [data, setData] = useState<{ view: DomainView | null; leads: Lead[] } | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/api/clients/${encodeURIComponent(slug)}/domain`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) { setData(d); setNow(Date.now()); } }).catch(() => {});
    return () => { alive = false; };
  }, [slug]);
  if (!data?.view) return null;
  return (
    <section aria-label="Website" className="space-y-4">
      <DomainCard key={slug} view={data.view} base={`/api/clients/${encodeURIComponent(slug)}/domain`} canChange />
      <div className={`${appCard} p-5`}>
        <h3 className="font-semibold text-text-primary">Website messages</h3>
        {data.leads.length === 0 ? <p className="mt-2 text-sm text-text-muted">No messages yet.</p> : (
          <ul className="mt-2 divide-y divide-white/[.05]">
            {data.leads.map((l) => (
              <li key={l.id} className="py-3 text-sm">
                <p className="text-text-primary">{l.name || "Someone"} <span className="text-text-muted">· {relativeDays(l.created_at, now)}</span></p>
                <p className="text-text-secondary">{[l.email, l.phone].filter(Boolean).join(" · ")}</p>
                {l.message && <p className="mt-1 whitespace-pre-wrap text-text-secondary">{l.message}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
```

  In `ClientDetail.tsx` import it and render `{client.services?.website && <SitePanel key={`site-${client.slug}`} slug={client.slug} />}` right after `<ClientWorkPanel … />` (line ~147).

- [ ] **Step 8: Verify** — tsc 0, eslint 0 errors, `npm test` pass. Dev on 3100 with `VERCEL_TOKEN` unset locally: the portal for `jontri-voice-test` (site status from Task 2 setup: set `status='client_approved'` if needed) shows the DomainCard; connecting `acme-test.example` returns the friendly "Domain connection isn't set up yet." as `domain_error` with records shown; owner client detail shows the same card and the test leads from Task 3. Screenshot portal Website card + owner panel at 1280 and 375; check no horizontal scroll (the records table scrolls inside its own box).

- [ ] **Step 9: Commit**

```bash
git add src/lib/site-domain-actions.ts "src/app/api/portal/[token]/domain/route.ts" "src/app/api/portal/[token]/domain/check/route.ts" "src/app/api/clients/[slug]/domain/route.ts" "src/app/api/clients/[slug]/domain/check/route.ts" src/components/app/DomainCard.tsx src/app/dashboard/_components/clients/SitePanel.tsx src/app/dashboard/_components/clients/ClientDetail.tsx "src/app/p/[token]/page.tsx" "src/app/p/[token]/PortalView.tsx" "src/app/p/[token]/sections/CrewSection.tsx"
git commit -m "Sites 3b: connect-your-domain card for clients and owner, website messages in portal and dashboard

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Hourly domain cron and dashboard signals

**Files:**
- Create: `src/lib/site-cron.ts`, `src/lib/site-cron.test.ts`
- Create: `src/app/api/cron/site-domains/route.ts`
- Modify: `vercel.json` (hourly cron)
- Modify: `src/lib/dashboard-home.ts`, `src/lib/dashboard-home.test.ts` (dns attention item; form messages count), `src/app/api/dashboard/home/route.ts`, `src/app/dashboard/HomeView.tsx`

**Interfaces:**
- Consumes: `checkSiteDomain` (Task 5), `goLive` (Task 4), `clientDnsNudgeEmail`, `clientSiteLeadEmail` (Tasks 3–4).
- Produces: `domainCronAction(s: { domain_status: string | null; domain_added_at: string | null; nudged_at: string | null }, nowMs: number): { check: boolean; expire: boolean; nudge: boolean }`;
  `needsAttention(clients, alerts, dnsWaiting?: { slug: string; business: string; domain: string }[])` (adds kind `"dns"`); `conversationsThisWeek(chats, audits, forms?: number): { chats: number; calls: number; forms: number }`.

- [ ] **Step 1: Write the failing test** `src/lib/site-cron.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { domainCronAction } from "./site-cron.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

test("pending domains are checked; nudged once after 3 days; expired after 14", () => {
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(1), nudged_at: null }, NOW), { check: true, expire: false, nudge: false });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(4), nudged_at: null }, NOW), { check: true, expire: false, nudge: true });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(4), nudged_at: ago(1) }, NOW), { check: true, expire: false, nudge: false });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(15), nudged_at: ago(10) }, NOW), { check: false, expire: true, nudge: false });
});

test("verified, error or missing domains are left alone", () => {
  for (const st of ["verified", "error", null]) assert.deepEqual(domainCronAction({ domain_status: st, domain_added_at: ago(4), nudged_at: null }, NOW), { check: false, expire: false, nudge: false });
});
```

Add to `src/lib/dashboard-home.test.ts`:

```ts
test("needsAttention lists domains waiting on DNS after the other kinds", () => {
  const items = needsAttention([c({ slug: "p", billing_status: "past_due" })], [], [{ slug: "d", business: "Dee", domain: "dee.com" }]);
  assert.deepEqual(items.map((i) => i.kind), ["past_due", "dns"]);
  assert.equal(items[1].text, "dee.com is waiting for DNS");
  assert.equal(items[1].href, "/dashboard/clients?client=d");
});

test("conversationsThisWeek includes website form messages", () => {
  assert.deepEqual(conversationsThisWeek(2, [], 3), { chats: 2, calls: 0, forms: 3 });
  assert.deepEqual(conversationsThisWeek(2, []), { chats: 2, calls: 0, forms: 0 });
});
```

Update the existing `conversationsThisWeek` expectation in that file to `{ chats: 4, calls: 7, forms: 0 }`.

- [ ] **Step 2: Run** both test files — Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/site-cron.ts`

```ts
/** What the hourly domain job does with one site. Pure — no imports. */
export function domainCronAction(s: { domain_status: string | null; domain_added_at: string | null; nudged_at: string | null }, nowMs: number): { check: boolean; expire: boolean; nudge: boolean } {
  const none = { check: false, expire: false, nudge: false };
  if (s.domain_status !== "pending" || !s.domain_added_at) return none;
  const age = nowMs - Date.parse(s.domain_added_at);
  if (Number.isNaN(age)) return none;
  if (age > 14 * 86_400_000) return { check: false, expire: true, nudge: false };
  return { check: true, expire: false, nudge: age > 3 * 86_400_000 && !s.nudged_at };
}
```

  In `src/lib/dashboard-home.ts`: add `"dns"` to `AttentionItem["kind"]`; add a third parameter `dnsWaiting: { slug: string; business: string; domain: string }[] = []` mapped to `{ kind: "dns", slug, business, text: `${domain} is waiting for DNS`, href: clientHref(slug) }` appended after `setup`; change `conversationsThisWeek(chats, audits, forms = 0)` to return `{ chats, calls, forms }`.

- [ ] **Step 4: Run** — Expected: PASS.

- [ ] **Step 5: Cron route** `src/app/api/cron/site-domains/route.ts`

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { cronAuthorized } from "@/lib/cron-auth";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { domainCronAction } from "@/lib/site-cron";
import { checkSiteDomain } from "@/lib/site-domain-actions";
import { goLive } from "@/lib/site-live";
import { clientDnsNudgeEmail, clientSiteLeadEmail } from "@/lib/lifecycle-emails";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Hourly: re-check waiting domains, nudge after 3 days, expire after 14, retry unsent lead emails, sweep go-live.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const sb = getSupabaseAdmin();
  const now = Date.now();
  const out = { checked: 0, expired: 0, nudged: 0, leadsRetried: 0, wentLive: 0 };

  const { data: sites } = await sb.from("sites").select("slug, status, domain, domain_status, domain_added_at, nudged_at, approved_version, live_version");
  for (const s of sites || []) {
    const a = domainCronAction(s as { domain_status: string | null; domain_added_at: string | null; nudged_at: string | null }, now);
    if (a.expire) {
      await sb.from("sites").update({ domain_status: "error", domain_error: "DNS never pointed to us. Check the records, then press Check now." }).eq("slug", s.slug);
      out.expired++;
    }
    if (a.check) {
      await checkSiteDomain(s.slug as string, origin);
      out.checked++;
    }
    if (a.nudge) {
      const { data: c } = await sb.from("clients").select("name, contact_email, portal_token").eq("slug", s.slug).maybeSingle();
      const { data: fresh } = await sb.from("sites").select("domain_status").eq("slug", s.slug).maybeSingle();
      if (c?.contact_email && fresh?.domain_status === "pending") {
        await sendMail({ to: c.contact_email as string, ...clientDnsNudgeEmail({ business: c.name as string, domain: s.domain as string, portalUrl: portalUrl(origin, c.portal_token as string) }) });
        await sb.from("sites").update({ nudged_at: new Date().toISOString() }).eq("slug", s.slug);
        out.nudged++;
      }
    }
    if (s.status === "client_approved" && s.approved_version !== null && s.live_version !== s.approved_version) {
      const r = await goLive(s.slug as string, origin);
      if (r.live) out.wentLive++;
    }
  }

  const dayAgo = new Date(now - 86_400_000).toISOString();
  const fiveMin = new Date(now - 5 * 60_000).toISOString();
  const { data: leads } = await sb.from("site_leads").select("id, slug, name, email, phone, message, extra").is("emailed_at", null).gte("created_at", dayAgo).lte("created_at", fiveMin).limit(50);
  for (const l of leads || []) {
    const { data: c } = await sb.from("clients").select("name, contact_email").eq("slug", l.slug).maybeSingle();
    const { data: site } = await sb.from("sites").select("domain, domain_status, subdomain").eq("slug", l.slug).maybeSingle();
    if (!c?.contact_email) continue;
    const host = site?.domain_status === "verified" && site.domain ? site.domain : site?.subdomain || "your website";
    const ok = await sendMail({ to: c.contact_email as string, replyTo: (l.email as string) || undefined, ...clientSiteLeadEmail({ business: c.name as string, host, lead: { name: l.name || "", email: l.email || "", phone: l.phone || "", message: l.message || "", extra: (l.extra || {}) as Record<string, string> } }) });
    if (ok) { await sb.from("site_leads").update({ emailed_at: new Date().toISOString() }).eq("id", l.id); out.leadsRetried++; }
  }
  return NextResponse.json(out);
}
```

- [ ] **Step 6: `vercel.json`** — add `{ "path": "/api/cron/site-domains", "schedule": "0 * * * *" }` to `crons`.

- [ ] **Step 7: Home wiring** — in `src/app/api/dashboard/home/route.ts`: also query `site_leads` count since 7 days and `sites` with `domain_status='pending'` and `domain_added_at < now-3d` (select slug, domain); pass `conversationsThisWeek(chats, audits, forms)` and `needsAttention(clients, alerts, dnsWaiting)` (business from `names`). In `HomeView.tsx`: add `dns: LuGlobe` to `ICON` and `dns: "text-[var(--app-amber)]"` to `TONE`; the conversations tile value becomes `chats + calls + forms` and hint `${chats} chats · ${calls} calls · ${forms} messages`.

- [ ] **Step 8: Verify** — `npm test` pass; tsc 0; eslint 0 errors. Dev: `curl -H "Authorization: Bearer <CRON_SECRET from .env.local, set temporarily>" localhost:3100/api/cron/site-domains` → JSON counts (use the same temporary-secret approach as the 3a tests and remove it afterwards); without the header → 401.

- [ ] **Step 9: Commit**

```bash
git add src/lib/site-cron.ts src/lib/site-cron.test.ts src/app/api/cron/site-domains/route.ts vercel.json src/lib/dashboard-home.ts src/lib/dashboard-home.test.ts src/app/api/dashboard/home/route.ts src/app/dashboard/HomeView.tsx
git commit -m "Sites 3b: hourly domain checks, DNS nudges, lead email retries; Home shows DNS waits and form messages

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Monday audit checks for live sites

**Files:**
- Modify: `src/lib/weekly-audit.ts`, `src/lib/weekly-audit.test.ts`
- Modify: `src/lib/weekly-audit-run.ts`

**Interfaces:**
- Consumes: `liveHost` (Task 4), `checkDomain` (Task 4).
- Produces: `liveSiteCheck(host: string, slug: string, r: { ok: boolean; status: number; siteHeader: string | null; https: boolean }): Check`; `domainPointsCheck(domain: string, state: { status: string; reason: string } | null): Check`; `formCheck(slug: string, hasForm: boolean, endpoint: { status: number; siteHeader: string | null } | null): Check`; `formPresent(html: string): boolean`.

- [ ] **Step 1: Write the failing tests** (append to `src/lib/weekly-audit.test.ts`, importing the new names)

```ts
test("liveSiteCheck: our site over HTTPS passes; parked or moved fails", () => {
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: true }).ok, true);
  assert.match(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: null, https: true }).detail, /isn't showing your Jontri website/);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: false, status: 0, siteHeader: null, https: true }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 500, siteHeader: "acme", https: true }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: false }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: true }).service, "website");
});

test("domainPointsCheck and formCheck", () => {
  assert.equal(domainPointsCheck("acme.com", { status: "verified", reason: "" }).ok, true);
  assert.match(domainPointsCheck("acme.com", { status: "pending", reason: "Your DNS doesn't point to us yet." }).detail, /A @ → 76\.76\.21\.21/);
  assert.equal(domainPointsCheck("acme.com", null).ok, null);
  assert.equal(formCheck("acme", true, { status: 405, siteHeader: "acme" }).ok, true);
  assert.equal(formCheck("acme", false, { status: 405, siteHeader: "acme" }).ok, false);
  assert.equal(formCheck("acme", true, null).ok, false);
  assert.equal(formPresent('<form action="/_jontri/contact" method="post">'), true);
  assert.equal(formPresent('<form action="#">'), false);
});
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement** in `src/lib/weekly-audit.ts`

```ts
export function liveSiteCheck(host: string, slug: string, r: { ok: boolean; status: number; siteHeader: string | null; https: boolean }): Check {
  const name = "Website loads";
  if (!r.ok) return { service: "website", name, ok: false, detail: `Couldn't load ${host}` };
  if (r.status >= 400) return { service: "website", name, ok: false, detail: `${host} returned an error page (${r.status})` };
  if (!r.https) return { service: "website", name, ok: false, detail: `${host} isn't loading over HTTPS` };
  if (r.siteHeader !== slug) return { service: "website", name, ok: false, detail: `${host} isn't showing your Jontri website (it may point somewhere else now)` };
  return { service: "website", name, ok: true, detail: `${host} is up` };
}

export function domainPointsCheck(domain: string, state: { status: string; reason: string } | null): Check {
  const name = "Domain points to us";
  if (!state) return { service: "website", name, ok: null, detail: "Couldn't check the domain this week" };
  if (state.status === "verified") return { service: "website", name, ok: true, detail: `${domain} points to Jontri` };
  return { service: "website", name, ok: false, detail: `${domain}: ${state.reason || "DNS changed"} Records: A @ → 76.76.21.21, CNAME www → cname.vercel-dns.com` };
}

export function formPresent(html: string): boolean {
  return /<form\b[^>]*action="\/_jontri\/contact"/i.test(html);
}

export function formCheck(slug: string, hasForm: boolean, endpoint: { status: number; siteHeader: string | null } | null): Check {
  const name = "Contact form works";
  if (!hasForm) return { service: "website", name, ok: false, detail: "The home page has no working contact form" };
  if (!endpoint || endpoint.siteHeader !== slug || endpoint.status !== 405) return { service: "website", name, ok: false, detail: "The form's handler didn't answer" };
  return { service: "website", name, ok: true, detail: "Form posts to Jontri" };
}
```

- [ ] **Step 4: Run** — Expected: PASS.

- [ ] **Step 5: Runner** — in `src/lib/weekly-audit-run.ts`:
  - import `liveSiteCheck, domainPointsCheck, formCheck, formPresent` from `@/lib/weekly-audit`, `liveHost` from `@/lib/site-live-rules`, `checkDomain` from `@/lib/vercel-domains`;
  - after `has` is defined, load `const { data: liveSite } = await sb.from("sites").select("slug, subdomain, domain, domain_status, live_version").eq("slug", slug).maybeSingle();` and `const host = liveSite && liveSite.live_version !== null ? liveHost(liveSite, (process.env.SITES_BASE_DOMAIN || "").toLowerCase()) : null;`
  - in the chatbot block: when `host` is set, push `{ service: "chatbot", name: "Chatbot code on website", ok: true, detail: "Built into your Jontri website" }` instead of fetching the old site;
  - in the seo block: when `host` is set use `new URL(`https://${host}/`)` instead of the old `websiteUrl`;
  - add a website block when `host` is set:

```ts
    if (host && liveSite) {
      const home = await withRetry(
        async () => {
          const r = await fetch(`https://${host}/`, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
          return { ok: true, status: r.status, siteHeader: r.headers.get("x-jontri-site"), https: r.url.startsWith("https://"), html: await r.text() };
        },
        (v) => v.status < 400 && v.siteHeader === slug,
      ).catch(() => ({ ok: false, status: 0, siteHeader: null, https: true, html: "" }));
      checks.push(liveSiteCheck(host, slug, home));
      if (liveSite.domain && host === liveSite.domain) {
        const d = await checkDomain(liveSite.domain);
        checks.push(domainPointsCheck(liveSite.domain, d.ok ? d.state : null));
      }
      const ep = await fetch(`https://${host}/_jontri/contact`, { signal: AbortSignal.timeout(15_000) }).then((r) => ({ status: r.status, siteHeader: r.headers.get("x-jontri-site") })).catch(() => null);
      checks.push(formCheck(slug, formPresent(home.html), ep));
    }
```

- [ ] **Step 6: Verify** — `npm test` pass; tsc 0; eslint 0 errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/weekly-audit.ts src/lib/weekly-audit.test.ts src/lib/weekly-audit-run.ts
git commit -m "Sites 3b: Monday audit checks the live site, its domain and its form

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Settings, restore test data, final checks

**Files:** none in the repo (Vercel env + database), plus fixes from screenshots if any.

- [ ] **Step 1: Ask the user** (stop point: secret) whether to copy the Vercel token from their memory notes into Vercel env as `VERCEL_TOKEN` (production), and add `VERCEL_PROJECT_ID=prj_KnYpyf72Bkt0eAwZQLwA2ShtPNMp` and `VERCEL_TEAM_ID=team_wDniXa1KTpgCkLOUTYRcHwMk`. Only on "yes": pipe each value into `vercel env add NAME production` without printing. If no, tell them where to add it.

- [ ] **Step 2: Restore the test site** with Supabase MCP to the values recorded in Task 2 step 8 (domain, domain_status, live_version, plus status if changed). List the test `site_leads` ids for the user to delete in the SQL editor (deletes are user-run).

- [ ] **Step 3: Final checks** — stop dev and confirm port 3100 is free; `npm test` all pass; `npx eslint src` 0 errors; `npx next build` succeeds. Screenshot (two rounds) the portal Website card and owner SitePanel at 1280/375; confirm `/`, `/sign-in`, `/dashboard` unchanged.

- [ ] **Step 4: Commit** any screenshot fixes by explicit path.
