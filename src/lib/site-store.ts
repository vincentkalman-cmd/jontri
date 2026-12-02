import { getSupabaseAdmin } from "@/lib/supabase";
import { isMockupId } from "@/lib/mockup-prompt";

export type SiteRow = { slug: string; status: string; draft_version: number | null; approved_version: number | null; preview_token: string; viewer: "owner" | "client" };

/** The client's preview_token shows approved versions only; the owner_token (Review tab) shows drafts. */
export async function getSiteByToken(token: string): Promise<SiteRow | null> {
  if (!isMockupId(token)) return null;
  const cols = "slug, status, draft_version, approved_version, preview_token, owner_token";
  const sb = getSupabaseAdmin();
  const { data: owner } = await sb.from("sites").select(cols).eq("owner_token", token).maybeSingle();
  if (owner) return { ...(owner as Omit<SiteRow, "viewer">), viewer: "owner" };
  const { data: client } = await sb.from("sites").select(cols).eq("preview_token", token).maybeSingle();
  return client ? { ...(client as Omit<SiteRow, "viewer">), viewer: "client" } : null;
}

export async function getSitePage(slug: string, version: number, path: string): Promise<{ html: string; pages: { path: string; title: string }[] } | null> {
  const { data } = await getSupabaseAdmin().from("site_versions").select("pages").eq("slug", slug).eq("version", version).maybeSingle();
  const pages = (data?.pages || []) as { path: string; title: string; html: string }[];
  const page = pages.find((p) => p.path === path);
  return page ? { html: page.html, pages: pages.map((p) => ({ path: p.path, title: p.title })) } : null;
}

type LiveRow = { slug: string; live_version: number | null; subdomain: string | null; domain: string | null; domain_status: string | null; domain_live_at: string | null };
const LIVE_COLS = "slug, live_version, subdomain, domain, domain_status, domain_live_at";

/** The live site for a public host. Subdomains forward to the client's own domain once it is live there. */
export async function getLiveSiteByHost(host: string, base: string): Promise<{ slug: string; liveVersion: number; canonicalHost: string; redirectTo?: string } | null> {
  const sb = getSupabaseAdmin();
  const h = host.toLowerCase();
  if (base && h.endsWith(`.${base}`)) {
    const sub = h.slice(0, -(base.length + 1));
    if (!sub || sub.includes(".")) return null;
    const row = (await sb.from("sites").select(LIVE_COLS).eq("subdomain", sub).maybeSingle()).data as LiveRow | null;
    if (!row || row.live_version === null) return null;
    if (row.domain && row.domain_status === "verified" && row.domain_live_at) return { slug: row.slug, liveVersion: row.live_version, canonicalHost: row.domain, redirectTo: `https://${row.domain}` };
    return { slug: row.slug, liveVersion: row.live_version, canonicalHost: h };
  }
  const apex = h.replace(/^www\./, "");
  const row = (await sb.from("sites").select(LIVE_COLS).eq("domain", apex).maybeSingle()).data as LiveRow | null;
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
  const plan = (v.plan || {}) as { tagline?: unknown };
  return { name: (c?.name as string) || slug, tagline: typeof plan.tagline === "string" ? plan.tagline : "", pages };
}
