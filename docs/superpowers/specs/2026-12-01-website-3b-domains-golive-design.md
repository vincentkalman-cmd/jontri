# Website 3b — domains, go-live, contact form, audit checks — design

Date: 2026-12-01
Status: approved in conversation (sections 1–4), awaiting written-spec review
Builds on: `2026-11-29-website-build-3a-design.md` (generate → owner review → client review), and the
dashboard/portal redesign (`2026-12-01-dashboard-portal-redesign-design.md`).

## Goal

A client-approved website goes live by itself: first on a free Jontri subdomain, then on the client's own
domain once its DNS checks out. The live site serves its own robots/sitemap/llms files, its contact form
emails the business and saves a lead, and the Monday audit checks the live site.

## Decisions (from the user)

- Clients without a domain get a free subdomain (`<business>.<SITES_BASE_DOMAIN>`).
- Option A: the free subdomains live on a separate domain bought once for all clients (name not chosen yet:
  candidates jontrisites.com $12.03/yr, jontri.site, jontri.app). It is a setting, `SITES_BASE_DOMAIN`.
  Until it is set, the free-subdomain step is skipped and a site waits for the client's own domain.
- Contact form: email the business owner and save the message as a lead.
- Go-live is automatic once the site is client-approved and (for an own domain) DNS verifies.

## Out of scope

- Buying domains for clients; email hosting; SMS alerts.
- Editing a live site outside the existing review flow (changes still go owner review → client review).
- jontri.com itself: marketing pages, dashboard, portal routes keep working exactly as now.

## Section 1 — Data and serving

### Schema (one migration, applied via Supabase MCP after telling the user)

`sites` gains:
- `subdomain text unique` — label only (e.g. `acme-plumbing`), set when first going live on the base domain.
- `domain text unique` — the client's own apex domain, lower-case, no `www`.
- `domain_status text` check in (`pending`, `verified`, `error`) — null when no domain.
- `domain_error text`, `domain_added_at timestamptz`, `domain_checked_at timestamptz`.
- `live_version int` — the version served publicly; null = not live.
- `live_at timestamptz`, `domain_live_at timestamptz`.
- `nudged_at timestamptz` — the 3-day DNS reminder was sent.

New `site_leads`:
- `id bigint identity pk`, `slug text not null`, `name text`, `email text`, `phone text`, `message text`,
  `extra jsonb not null default '{}'` (other fields, capped), `ip_hash text`, `emailed_at timestamptz`,
  `created_at timestamptz default now()`; index `(slug, created_at)`; RLS enabled, no policies
  (service role only, like other tables).

`live_version` is separate from `draft_version`/`approved_version`: new drafts and client re-reviews never
change what is live until the client approves again (then `live_version = approved_version`).

### Host routing

- `src/middleware.ts` gains host routing that runs before the existing owner-auth logic:
  a request whose host is NOT one of the app hosts is rewritten to `/_site/<host><path>`.
  App hosts: `jontri.com`, `www.jontri.com`, `localhost`, `127.0.0.1`, `*.vercel.app`, and
  `NEXT_PUBLIC_SITE_URL`'s host. A pure `siteHostFor(host, appHosts)` decides (unit-tested).
- The matcher widens to all paths except `_next/static`, `_next/image` and `favicon.ico`; for app hosts the
  middleware behaves exactly as today (same protected paths, same redirects).
- `src/app/_site/[host]/[[...path]]/route.ts` (GET) resolves the site:
  - host equals `<sub>.<SITES_BASE_DOMAIN>` → by `subdomain`;
  - host equals `domain` or `www.<domain>` → by `domain` (www is redirected to apex by Vercel; also 301 here);
  - a subdomain whose site has a verified, live own domain → 301 to `https://<domain><path>`.
  - no site, or `live_version` null → plain 404 (noindex).
- Serves the live version's page HTML (`getSitePage(slug, live_version, path)`), plus:
  - `/robots.txt`: allow all, `Sitemap: https://<host>/sitemap.xml`;
  - `/sitemap.xml`: every page path of the live version on the canonical host;
  - `/llms.txt`: business name, one-line summary and page list from the live version's plan.
- Live page transform (pure `liveHtml(html, { host })`, unit-tested): every `<form>` gets
  `action="/_jontri/contact" method="post"` and a hidden honeypot `<input name="company_website" …>` plus a
  hidden `page` field; canonical/og URLs use `https://<canonical host>`; when `?sent=1`, a thank-you
  banner is inserted at the top of `<main>`.
- Response headers: `X-Jontri-Site: <slug>`, `Content-Security-Policy` =
  `default-src 'none'; script-src 'self' 'unsafe-inline' https://jontri.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://jontri.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
- The chatbot script on live pages keeps loading from `https://jontri.com/api/chatbot` (absolute origin).

## Section 2 — Connecting a domain

- Pure `normalizeDomain(input)` (unit-tested): trims, lower-cases, strips scheme, path, port and a leading
  `www.`; rejects IPs, `localhost`, Jontri's own hosts and the base domain, labels > 63, total > 253,
  non-ASCII (v1 ASCII only), missing TLD. Returns `{ ok: true, domain } | { ok: false, error }` in plain words.
- `src/lib/vercel-domains.ts` (server): `addDomain(domain)` adds `domain` and `www.<domain>` (www with
  `redirect: domain`, 308) to the project; `checkDomain(domain)` reads project-domain verification and
  `/v6/domains/<domain>/config` (`misconfigured`); `removeDomain(domain)`. Uses `VERCEL_TOKEN`,
  `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`. Returns plain results; never throws.
  "Already added to this project" counts as success.
- DNS instructions (pure `dnsRecords(domain, verification?)`): A `@` → `76.76.21.21`; CNAME `www` →
  `cname.vercel-dns.com`; plus any TXT records Vercel's verification returns.
- Portal: a **Connect your domain** card appears once the site is `client_approved` (Website step/tab).
  Input → `POST /api/portal/[token]/domain` {domain}; shows records with copy buttons, registrar help
  (GoDaddy, Namecheap, Squarespace/Google, Cloudflare "DNS only"), status chip (Waiting for DNS /
  Connected / Problem + reason), **Check now** (`POST …/domain/check`, rate limited 1/10s).
  Change/remove (`DELETE …/domain`) only while not live on that domain.
- Owner: same card in the client detail panel via owner routes under `/api/clients/[slug]/domain`
  (owner may change/remove at any time; removing a live domain falls back to the subdomain if any).
- Hourly cron `GET /api/cron/site-domains` (CRON_SECRET): checks every `pending` domain added < 14 days
  ago; after 14 days marks `error` "DNS never pointed to us"; sends the 3-day nudge once; retries unsent
  lead emails (Section 3); runs go-live for any site that became eligible.
- Home/Workforce: a domain `pending` for > 3 days is a Needs-attention item ("Waiting for DNS").

### Go-live (one function, `goLive(slug)` in `site-live.ts`, idempotent)

- Eligible when `sites.status = client_approved` and `approved_version` is set.
- If `SITES_BASE_DOMAIN` is set and `subdomain` is null → assign a subdomain (pure `subdomainFor(name,
  taken)`: kebab of business name, ≤ 40 chars, `-2`, `-3`… on collision) and add `<sub>.<base>` to the
  Vercel project (the base domain carries a wildcard; adding per-subdomain is still done so SSL issues).
- Sets `live_version = approved_version`, `live_at` (first time), and when the own domain is `verified`,
  `domain_live_at` (first time). Uses a conditional update so two callers can't double-send emails.
- Called from: client approves the website (`website-review` approve), domain check success, hourly cron.
- Emails (lifecycle-emails.ts): client "Your website is live" (address, form note, connect-domain hint when
  on subdomain), client "Your domain is connected", owner short notes for both, client 3-day DNS nudge.
- Later client re-approvals (after changes) update `live_version` the same way; no "live" email repeat,
  a short "Your website changes are live" instead.

## Section 3 — Contact form

- `POST /_jontri/contact` on a site host (rewritten by middleware to `/_site/<host>/_jontri/contact`,
  handled by the same route file's POST): form-encoded or JSON.
- Pure `parseLead(fields)` (unit-tested): picks name/email/phone/message by field name or type keywords;
  other fields into `extra` (max 10 keys, 500 chars each); message ≤ 5,000 chars; requires a message or an
  email or a phone; email format checked loosely.
- Spam: honeypot `company_website` filled → 303 to `?sent=1` without saving; rate limit 5 per IP hash per
  site per hour (existing `rateLimit`); body > 20 KB rejected.
- Saves to `site_leads` (ip hash = sha256(ip + CRON_SECRET), never the raw IP).
- Emails the client's `contact_email` ("New message from your website", reply-to = visitor email when
  valid); sets `emailed_at` on success. Failures stay null and are retried by the hourly cron (max 24h).
- Responds 303 to `<page>?sent=1` (no JS needed).
- Previews keep `form-action 'none'` and show "The form starts working once your site is live." under forms.
- Portal Live Overview: "Messages from your website" (latest 10) + "Messages this week" stat.
- Owner: client detail lists messages; Home conversations tile adds form messages.

## Section 4 — Monday audit

For clients whose site has `live_version` set (checks added in `weekly-audit-run.ts`; pure check builders
in `weekly-audit.ts`, unit-tested):
- **Site loads**: GET `https://<live host>/` → 200, HTTPS, and `X-Jontri-Site` equals the slug.
- **Domain points to us** (own domain only): `checkDomain` not misconfigured; otherwise the problem lists
  the records to fix.
- **Form works**: the live page HTML contains a form posting to `/_jontri/contact`, and `GET
  /_jontri/contact` on the host answers 405 with `X-Jontri-Site`.
- For Jontri-hosted sites the "chatbot on website" check passes (our pages include it) and the SEO check
  uses the live host instead of the old `websiteUrl`.
- Results flow through the existing alert path (Review tab Recheck / Send anyway; healthy summary).

## Settings the owner provides

- `VERCEL_TOKEN` (scoped to the team), `VERCEL_PROJECT_ID` (`prj_KnYpyf72Bkt0eAwZQLwA2ShtPNMp`),
  `VERCEL_TEAM_ID` (`team_wDniXa1KTpgCkLOUTYRcHwMk`) in Vercel env (token piped in without display, only
  with the user's OK).
- Later: `SITES_BASE_DOMAIN` once the domain is bought, with a wildcard `*.<base>` added to the project.
- Vercel Pro (hourly cron; commercial use).

## Error handling

- Vercel API failures: domain stays `pending` with "Couldn't check right now"; cron retries.
- Unknown host or not-live site: 404 with noindex; never another client's site.
- Lead email failure: lead saved, retried hourly; never lost.
- Middleware host routing must never affect app hosts; a unit test pins the host list.

## Testing

- Unit: `siteHostFor`, `normalizeDomain`, `dnsRecords`, `subdomainFor`, `liveHtml`, `parseLead`,
  sitemap/robots/llms builders, new audit check builders, go-live eligibility.
- Integration on localhost: a hosts-file-free check using `curl -H "Host: test.example"` against
  `localhost:3100` for routing, 404s, robots/sitemap, form POST → lead row + 303, rate limit.
- Live: after deploy, the test client's site on the base subdomain once `SITES_BASE_DOMAIN` exists;
  until then, verified with a domain the owner supplies or with Host-header tests only.
