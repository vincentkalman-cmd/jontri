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
  // Client sites are never served under jontri.com.
  if (pathname === "/site-host" || pathname.startsWith("/site-host/")) return { kind: "block" };
  return { kind: "app" };
}

export function normalizeDomain(input: string, baseDomain?: string, reserved: string[] = []): { ok: true; domain: string } | { ok: false; error: string } {
  let s = (input || "").trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
  if (!s) return { ok: false, error: "Type your domain, like yourbusiness.com." };
  if (/[^a-z0-9.-]/.test(s)) return { ok: false, error: "Use letters, numbers and dashes only, like yourbusiness.com." };
  if (/^\d+(\.\d+){3}$/.test(s)) return { ok: false, error: "That's an IP address. Type your domain name, like yourbusiness.com." };
  const labels = s.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels[labels.length - 1])) return { ok: false, error: "Add the ending of your domain, like .com." };
  if (s.length > 253 || labels.some((l) => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) return { ok: false, error: "That doesn't look like a domain. Check the spelling." };
  const base = (baseDomain || "").toLowerCase();
  const taken = reserved.map((r) => bareHost(r).replace(/^www\./, ""));
  if (s === "jontri.com" || s.endsWith(".jontri.com") || s.endsWith(".vercel.app") || (base && (s === base || s.endsWith(`.${base}`))) || taken.includes(s)) {
    return { ok: false, error: "That domain belongs to Jontri. Use your business's own domain." };
  }
  return { ok: true, domain: s };
}

// Common two-part endings, so shop.acme.co.uk is a subdomain but acme.co.uk is not.
const TWO_PART = ["co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "com.br", "com.mx", "co.za", "co.jp", "co.in", "com.sg", "com.cn"];

/** The registrable domain (what the client manages DNS for). */
export function apexOf(domain: string): string {
  const labels = domain.split(".");
  const n = TWO_PART.includes(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-n).join(".");
}
export const isApex = (domain: string) => apexOf(domain) === domain;

/** Records to add at the registrar. Apex: A + www CNAME. Subdomain: one CNAME for its own label. Names are relative to the apex. */
export function dnsRecords(domain: string, verification: { type: string; domain: string; value: string }[] = []): { type: string; name: string; value: string }[] {
  const apex = apexOf(domain);
  const rel = (fqdn: string) => (fqdn === apex ? "@" : fqdn.endsWith(`.${apex}`) ? fqdn.slice(0, -(apex.length + 1)) : fqdn);
  const base =
    domain === apex
      ? [
          { type: "A", name: "@", value: "76.76.21.21" },
          { type: "CNAME", name: "www", value: "cname.vercel-dns.com" },
        ]
      : [{ type: "CNAME", name: rel(domain), value: "cname.vercel-dns.com" }];
  return [...base, ...verification.map((v) => ({ type: v.type, name: rel(v.domain), value: v.value }))];
}

/** The site-host handler answers only when the request's Host really is that site (defence in depth behind middleware). */
export function hostMatches(hostHeader: string | null, siteHost: string): boolean {
  return Boolean(hostHeader) && bareHost(hostHeader as string) === siteHost;
}

/** Adding a domain that's already on Jontri's Vercel project is only fine if this site already owns it. */
export function addOutcome(o: { posted: boolean; existsOnProject: boolean; mappedToThisSite: boolean }): "ok" | "taken" | "error" {
  if (o.posted) return "ok";
  if (o.existsOnProject) return o.mappedToThisSite ? "ok" : "taken";
  return "error";
}

export type DomainRow = {
  status: string;
  live_version: number | null;
  subdomain: string | null;
  domain: string | null;
  domain_status: "pending" | "verified" | "error" | null;
  domain_error: string | null;
  domain_live_at: string | null;
  domain_verification: { type: string; domain: string; value: string }[] | null;
};
export type DomainView = {
  siteStatus: string;
  liveUrl: string | null;
  domain: string | null;
  status: "pending" | "verified" | "error" | null;
  reason: string;
  records: { type: string; name: string; value: string }[];
  domainLive: boolean;
};

/** What the Connect-your-domain card shows, from the stored row (including Vercel's TXT verification records). */
export function domainViewOf(r: DomainRow, base: string): DomainView {
  const host = r.live_version === null ? null : r.domain && r.domain_status === "verified" ? r.domain : r.subdomain && base ? `${r.subdomain}.${base}` : null;
  return {
    siteStatus: r.status,
    liveUrl: host ? `https://${host}` : null,
    domain: r.domain,
    status: r.domain_status,
    reason: r.domain_error || "",
    records: r.domain ? dnsRecords(r.domain, r.domain_verification || []) : [],
    domainLive: Boolean(r.domain_live_at),
  };
}

export function subdomainFor(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "site";
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) {
    const c = `${base}-${i}`;
    if (!taken.includes(c)) return c;
  }
}
