"use client";

import { useEffect, useMemo, useState } from "react";
import { LEAD_STATUSES, type LeadStatus } from "@/lib/lead-model";
import type { LeadRecord } from "@/lib/lead-store";

const LABEL: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", booked: "Booked", signed_up: "Signed up", closed: "Closed" };
const SOURCE: Record<string, string> = { "site-score": "Site score", checklist: "Checklist", contact: "Contact form", signup: "Sign-up", mockup: "Website mockup" };
const ACTIONS: LeadStatus[] = ["contacted", "booked", "closed"];
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function ago(iso: string): string {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
}

export function LeadsPanel() {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [filter, setFilter] = useState<LeadStatus | "all">("new");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/leads")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Couldn't load leads.");
        setLeads(d.leads || []);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load leads."))
      .finally(() => setLoading(false));
  }, []);

  const shown = useMemo(() => (filter === "all" ? leads : leads.filter((l) => l.status === filter)), [leads, filter]);

  async function update(id: string, status: LeadStatus) {
    const prev = leads;
    setError("");
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, status } : l)));
    const r = await fetch("/api/leads", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) }).catch(() => null);
    if (!r?.ok) {
      setLeads(prev);
      setError("Couldn't update that lead. Try again.");
    }
  }

  return (
    <section aria-labelledby="leads-h" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="leads-h" className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Leads</h2>
          <p className="mt-1 text-sm text-text-muted">Everyone who left their details on jontri.com. New leads 2+ days old are in your morning email.</p>
        </div>
        <div role="tablist" aria-label="Filter leads" className="flex flex-wrap gap-2">
          {(["all", ...LEAD_STATUSES] as const).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={filter === s}
              onClick={() => setFilter(s)}
              className={`cursor-pointer rounded-full px-3 py-1.5 text-sm transition-colors duration-200 active:scale-[.98] ${focus} ${
                filter === s ? "bg-accent/15 text-accent" : "bg-bg-card text-text-secondary hover:text-text-primary border border-border"
              }`}
            >
              {s === "all" ? "All" : LABEL[s]} ({s === "all" ? leads.length : leads.filter((l) => l.status === s).length})
            </button>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {loading ? (
        <p className="py-12 text-center text-text-muted">Loading leads…</p>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-border bg-bg-card py-12 text-center text-sm text-text-muted">No leads here yet.</div>
      ) : (
        <ul className="space-y-3">
          {shown.map((l) => {
            const last = l.events[0];
            const mockupId = l.events.find((e) => e.source === "mockup" && typeof e.data?.mockupId === "string")?.data.mockupId as string | undefined;
            return (
              <li key={l.id} className="rounded-xl border border-border bg-bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-text-primary">{l.email}</p>
                    <p className="text-sm text-text-secondary">{[l.name, l.company, l.phone, l.website].filter(Boolean).join(" · ") || "No other details"}</p>
                  </div>
                  <span className="rounded-full border border-border px-2.5 py-1 text-xs text-text-secondary">{LABEL[l.status]}</span>
                </div>
                {last && (
                  <p className="mt-3 text-sm text-text-primary">
                    <span className="text-accent">{SOURCE[last.source] || last.source}</span> · {last.summary} <span className="text-text-muted">· {ago(last.at)}</span>
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href={`mailto:${l.email}?subject=${encodeURIComponent("Following up from Jontri")}`}
                    className={`cursor-pointer rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-[#021a15] transition-opacity duration-200 hover:opacity-90 active:scale-[.98] ${focus}`}
                  >
                    Reply
                  </a>
                  {mockupId && (
                    <a href={`/mockup/${mockupId}`} target="_blank" rel="noopener" className={`cursor-pointer rounded-lg border border-border px-3 py-2 text-sm text-text-primary transition-colors duration-200 hover:border-accent ${focus}`}>
                      View mockup
                    </a>
                  )}
                  {ACTIONS.filter((s) => s !== l.status).map((s) => (
                    <button
                      key={s}
                      onClick={() => update(l.id, s)}
                      className={`cursor-pointer rounded-lg border border-border px-3 py-2 text-sm text-text-primary transition-colors duration-200 hover:border-accent active:scale-[.98] ${focus}`}
                    >
                      Mark {LABEL[s]}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
