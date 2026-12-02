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
