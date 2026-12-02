/** When a client website goes live, and where. Pure — no imports. */
export type LiveSite = {
  status: string;
  approved_version: number | null;
  live_version: number | null;
  subdomain: string | null;
  domain: string | null;
  domain_status: string | null;
  live_at: string | null;
  domain_live_at: string | null;
};

export function goLivePlan(s: LiveSite, base: string): { live: boolean; assignSubdomain: boolean; firstLive: boolean; domainNowLive: boolean; changesLive: boolean } {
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

/** Turn Vercel's project-domain and DNS-config answers into one status for the card. */
export function domainState(
  projectDomain: { verified?: boolean; verification?: Verification[] } | null,
  config: { misconfigured?: boolean } | null,
): { status: "pending" | "verified" | "error"; reason: string; verification: { type: string; domain: string; value: string }[] } {
  if (!projectDomain) return { status: "error", reason: "This domain isn't connected yet. Remove it and add it again.", verification: [] };
  const verification = (projectDomain.verification || []).map(({ type, domain, value }) => ({ type, domain, value }));
  if (projectDomain.verified === false && verification.length) {
    return { status: "pending", reason: "This domain is used on another Vercel account. Add the TXT record below to prove it's yours.", verification };
  }
  if (!config || config.misconfigured !== false) return { status: "pending", reason: "Your DNS doesn't point to us yet. Changes can take a few hours.", verification };
  return { status: "verified", reason: "", verification: [] };
}
