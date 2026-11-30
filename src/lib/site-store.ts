import { getSupabaseAdmin } from "@/lib/supabase";
import { isMockupId } from "@/lib/mockup-prompt";

export type SiteRow = { slug: string; status: string; draft_version: number | null; approved_version: number | null; preview_token: string };

export async function getSiteByToken(token: string): Promise<SiteRow | null> {
  if (!isMockupId(token)) return null;
  const { data } = await getSupabaseAdmin().from("sites").select("slug, status, draft_version, approved_version, preview_token").eq("preview_token", token).maybeSingle();
  return (data as SiteRow) || null;
}

export async function getSitePage(slug: string, version: number, path: string): Promise<{ html: string; pages: { path: string; title: string }[] } | null> {
  const { data } = await getSupabaseAdmin().from("site_versions").select("pages").eq("slug", slug).eq("version", version).maybeSingle();
  const pages = (data?.pages || []) as { path: string; title: string; html: string }[];
  const page = pages.find((p) => p.path === path);
  return page ? { html: page.html, pages: pages.map((p) => ({ path: p.path, title: p.title })) } : null;
}
