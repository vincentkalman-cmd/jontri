import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isMockupId } from "@/lib/mockup-prompt";
import { getMockup, mockupStateNow } from "@/lib/mockup-store";
import { BOOKING_URL } from "@/lib/constants";
import { mockupBtn } from "./ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your website concept · Jontri", robots: { index: false, follow: false } };

export default async function MockupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = isMockupId(id) ? await getMockup(id) : null;
  const state = m ? mockupStateNow(m) : "gone";
  if (!m || state === "gone") notFound();

  if (state === "building") {
    return (
      <main className="grid min-h-dvh place-items-center bg-bg-primary px-6 text-center text-text-primary">
        <div className="max-w-md">
          <h1 className="font-display text-3xl tracking-tight">Your redesign is still being built</h1>
          <p className="mt-3 leading-relaxed text-text-secondary">It usually takes about 2 minutes. Refresh this page shortly, or watch your inbox.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-dvh flex-col bg-bg-primary">
      <header className="flex items-center justify-between gap-2 px-4 py-2 text-sm text-text-secondary shadow-[0_1px_0_rgba(255,255,255,0.08),0_8px_24px_-12px_rgba(53,224,194,0.18)]">
        <p className="min-w-0 truncate">
          <span className="font-semibold text-text-primary">Concept by Jontri</span>
          <span className="hidden sm:inline"> for {m.site}</span>
        </p>
        <nav className="flex gap-2" aria-label="Next steps">
          <a href={BOOKING_URL} className={`${mockupBtn} bg-accent text-accent-ink`}>Book a call</a>
          <a href="/onboarding" className={`${mockupBtn} bg-white/[.08] text-text-primary hover:bg-white/[.12]`}>Sign up</a>
        </nav>
      </header>
      <iframe
        title={`Website concept for ${m.site}`}
        src={`/mockup/${id}/raw`}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        className="w-full flex-1 border-0 bg-white"
      />
    </main>
  );
}
