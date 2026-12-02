import { getSupabaseAdmin } from "@/lib/supabase";
import { normalizeDomain, dnsRecords } from "@/lib/site-domains";
import { liveHost } from "@/lib/site-live-rules";
import { addDomain, checkDomain, removeDomain } from "@/lib/vercel-domains";
import { goLive } from "@/lib/site-live";

export type DomainView = {
  siteStatus: string;
  liveUrl: string | null;
  domain: string | null;
  status: "pending" | "verified" | "error" | null;
  reason: string;
  records: { type: string; name: string; value: string }[];
  domainLive: boolean;
};

const COLS = "status, live_version, subdomain, domain, domain_status, domain_error, domain_live_at";
const base = () => (process.env.SITES_BASE_DOMAIN || "").trim().toLowerCase();
type Row = {
  status: string;
  live_version: number | null;
  subdomain: string | null;
  domain: string | null;
  domain_status: "pending" | "verified" | "error" | null;
  domain_error: string | null;
  domain_live_at: string | null;
};

function toView(r: Row, verification: { type: string; domain: string; value: string }[] = []): DomainView {
  const host = r.live_version !== null ? liveHost(r, base()) : null;
  return {
    siteStatus: r.status,
    liveUrl: host ? `https://${host}` : null,
    domain: r.domain,
    status: r.domain_status,
    reason: r.domain_error || "",
    records: r.domain ? dnsRecords(r.domain, verification) : [],
    domainLive: Boolean(r.domain_live_at),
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

/** Ask Vercel about the client's domain, save the answer, and go live when it checks out. */
export async function checkSiteDomain(slug: string, origin: string): Promise<DomainView | null> {
  const r = await load(slug);
  if (!r?.domain) return r ? toView(r) : null;
  const res = await checkDomain(r.domain);
  const now = new Date().toISOString();
  if (!res.ok) {
    await getSupabaseAdmin().from("sites").update({ domain_error: res.error, domain_checked_at: now }).eq("slug", slug);
    return toView({ ...r, domain_error: res.error });
  }
  // A live domain that briefly fails a check stays live; the Monday audit reports DNS problems.
  const status = r.domain_status === "verified" && res.state.status !== "verified" && r.domain_live_at ? "verified" : res.state.status;
  await getSupabaseAdmin().from("sites").update({ domain_status: status, domain_error: res.state.reason || null, domain_checked_at: now }).eq("slug", slug);
  if (status === "verified") await goLive(slug, origin);
  const fresh = await load(slug);
  return fresh ? toView(fresh, res.state.verification) : null;
}

export async function connectDomain(
  slug: string,
  input: string,
  o: { owner: boolean; origin: string },
): Promise<{ ok: true; view: DomainView } | { ok: false; status: number; error: string }> {
  const r = await load(slug);
  if (!r) return { ok: false, status: 404, error: "No website yet." };
  if (!o.owner && r.status !== "client_approved") return { ok: false, status: 409, error: "Approve your website first, then connect your domain." };
  if (!o.owner && r.domain_live_at) return { ok: false, status: 409, error: "Your domain is live. Reply to any Jontri email to change it." };
  const n = normalizeDomain(input, base());
  if (!n.ok) return { ok: false, status: 400, error: n.error };
  const sb = getSupabaseAdmin();
  const { data: other } = await sb.from("sites").select("slug").eq("domain", n.domain).neq("slug", slug).maybeSingle();
  if (other) return { ok: false, status: 409, error: "That domain is already connected to another Jontri website." };
  if (r.domain && r.domain !== n.domain) await Promise.all([removeDomain(r.domain), removeDomain(`www.${r.domain}`)]);
  const added = await addDomain(n.domain);
  if (added.ok) await addDomain(`www.${n.domain}`, n.domain);
  await sb
    .from("sites")
    .update({
      domain: n.domain,
      domain_status: "pending",
      domain_error: added.ok ? null : added.error || "Couldn't add the domain right now.",
      domain_added_at: new Date().toISOString(),
      domain_live_at: null,
      nudged_at: null,
    })
    .eq("slug", slug);
  const view = added.ok ? await checkSiteDomain(slug, o.origin) : await siteDomainView(slug);
  return { ok: true, view: view as DomainView };
}

export async function removeSiteDomain(slug: string, o: { owner: boolean }): Promise<{ ok: true; view: DomainView } | { ok: false; status: number; error: string }> {
  const r = await load(slug);
  if (!r?.domain) return { ok: false, status: 404, error: "No domain to remove." };
  if (!o.owner && r.domain_live_at) return { ok: false, status: 409, error: "Your domain is live. Reply to any Jontri email to change it." };
  await Promise.all([removeDomain(r.domain), removeDomain(`www.${r.domain}`)]);
  await getSupabaseAdmin()
    .from("sites")
    .update({ domain: null, domain_status: null, domain_error: null, domain_added_at: null, domain_checked_at: null, domain_live_at: null, nudged_at: null })
    .eq("slug", slug);
  return { ok: true, view: (await siteDomainView(slug)) as DomainView };
}
