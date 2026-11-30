import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getSiteByToken, getSitePage } from "@/lib/site-store";
import { previewVersion } from "@/lib/site-plan";
import { mockupBtn } from "@/app/mockup/[id]/ui";

export const dynamic = "force-dynamic";

/** "/" → Home, "/services/drain-cleaning" → Drain cleaning. Short labels for the preview's page list. */
function navLabel(path: string): string {
  if (path === "/") return "Home";
  const last = path.split("/").filter(Boolean).pop() || "";
  const words = last.replace(/-/g, " ");
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 28);
}
export const metadata: Metadata = { title: "Website preview · Jontri", robots: { index: false, follow: false }, referrer: "no-referrer" };

// Private website preview: a page list on top, the site itself in a sandboxed frame (no access to jontri.com).
export default async function SitePreviewPage({ params }: { params: Promise<{ token: string; path?: string[] }> }) {
  const { token, path } = await params;
  const site = await getSiteByToken(token);
  const version = site ? previewVersion(site, site.viewer) : null;
  if (!site || !version) notFound();
  const current = "/" + (path || []).join("/");
  const page = await getSitePage(site.slug, version, current);
  if (!page) notFound();
  const { data: client } = await getSupabaseAdmin().from("clients").select("name").eq("slug", site.slug).maybeSingle();
  const raw = `/site-preview/${token}/raw${current === "/" ? "" : current}`;

  return (
    <main className="flex h-dvh flex-col bg-bg-primary">
      <header className="flex flex-col gap-2 px-4 py-2 text-sm text-text-secondary shadow-[0_1px_0_rgba(255,255,255,0.08),0_8px_24px_-12px_rgba(53,224,194,0.18)] sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 truncate">
          <span className="font-semibold text-text-primary">Website preview</span>
          <span> · {client?.name || "your business"}</span>
        </p>
        <div className="flex min-w-0 items-center gap-2">
          <nav className="flex min-w-0 gap-1 overflow-x-auto" aria-label="Pages">
            {page.pages.map((p) => (
              <a
                key={p.path}
                href={`/site-preview/${token}${p.path === "/" ? "" : p.path}`}
                aria-current={p.path === current ? "page" : undefined}
                className={`${mockupBtn} whitespace-nowrap ${p.path === current ? "bg-accent/15 text-accent" : "text-text-secondary hover:bg-white/[.06] hover:text-text-primary"}`}
              >
                {navLabel(p.path)}
              </a>
            ))}
          </nav>
          <a href={raw} target="_blank" rel="noopener" className={`${mockupBtn} hidden whitespace-nowrap bg-white/[.08] text-text-primary hover:bg-white/[.12] sm:inline-block`}>
            Open in a new tab ↗
          </a>
        </div>
      </header>
      <iframe
        title={`Website preview for ${client?.name || "your business"}`}
        src={raw}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        className="w-full flex-1 border-0 bg-white"
      />
    </main>
  );
}
