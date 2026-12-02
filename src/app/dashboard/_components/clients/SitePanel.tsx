"use client";

import { useEffect, useState } from "react";
import { DomainCard } from "@/components/app/DomainCard";
import { appCard } from "@/components/app/ui";
import { relativeDays } from "@/lib/app-format";
import type { DomainView } from "@/lib/site-domain-actions";

type Lead = { id: number; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string };

/** Owner view of a client's website: domain connection and contact-form messages. */
export function SitePanel({ slug }: { slug: string }) {
  const [data, setData] = useState<{ view: DomainView | null; leads: Lead[]; at: number } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/clients/${encodeURIComponent(slug)}/domain`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setData({ ...d, at: Date.now() });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);
  if (!data?.view) return null;
  return (
    <section aria-label="Website" className="space-y-4">
      <DomainCard key={slug} view={data.view} base={`/api/clients/${encodeURIComponent(slug)}/domain`} canChange />
      <div className={`${appCard} p-5`}>
        <h3 className="font-semibold text-text-primary">Website messages</h3>
        {data.leads.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">No messages yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-white/[.05]">
            {data.leads.map((l) => (
              <li key={l.id} className="py-3 text-sm">
                <p className="text-text-primary">
                  {l.name || "Someone"} <span className="text-text-muted">· {relativeDays(l.created_at, data.at)}</span>
                </p>
                {(l.email || l.phone) && <p className="text-text-secondary">{[l.email, l.phone].filter(Boolean).join(" · ")}</p>}
                {l.message && <p className="mt-1 whitespace-pre-wrap text-text-secondary">{l.message}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
