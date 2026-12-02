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
  let q = sb
    .from("sites")
    .update({
      live_version: site.approved_version,
      ...(plan.firstLive ? { live_at: now } : {}),
      ...(plan.domainNowLive ? { domain_live_at: now } : {}),
      updated_at: now,
    })
    .eq("slug", slug);
  q = site.live_version === null ? q.is("live_version", null) : q.eq("live_version", site.live_version);
  if (site.domain_live_at === null) q = q.is("domain_live_at", null);
  if (site.live_at === null) q = q.is("live_at", null);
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
