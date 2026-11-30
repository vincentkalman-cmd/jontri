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
