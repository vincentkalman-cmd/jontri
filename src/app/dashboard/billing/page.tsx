"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LuRefreshCw, LuExternalLink } from "react-icons/lu";
import { PageHeader, Tile, LoadError, StatusPill, appCard, appGhostBtn, focusRing } from "@/components/app/ui";
import { formatUsd, shortDate } from "@/lib/app-format";
import type { BillingStats } from "@/lib/billing-stats";
import { RevenueChart } from "./RevenueChart";

type Resp =
  | { ok: true; testMode: boolean; stats: BillingStats; clients: Record<string, { slug: string; name: string }> }
  | { ok: false; reason: "no_key" | "error"; error?: string };

const day = (unixSec: number) => shortDate(new Date(unixSec * 1000).toISOString());

export default function BillingPage() {
  const [data, setData] = useState<Resp | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setFailed(false);
    setRefreshing(refresh);
    try {
      const res = await fetch(`/api/dashboard/billing${refresh ? "?refresh=1" : ""}`);
      setData(await res.json());
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const who = (customer: string | null, fallback: string) => {
    const c = data && data.ok && customer ? data.clients[customer] : undefined;
    return c ? (
      <Link href={`/dashboard/clients?client=${encodeURIComponent(c.slug)}`} className={`rounded text-text-primary underline-offset-4 hover:underline ${focusRing}`}>
        {c.name}
      </Link>
    ) : (
      <span className="text-text-primary">{fallback || "Unknown customer"}</span>
    );
  };

  const header = (
    <PageHeader
      title="Billing"
      subtitle="Read-only from Stripe. Refunds and changes happen in Stripe."
      actions={
        <>
          {data?.ok && data.testMode && <StatusPill tone="waiting">Test mode</StatusPill>}
          <button type="button" onClick={() => load(true)} disabled={refreshing} className={appGhostBtn}>
            <LuRefreshCw size={16} aria-hidden /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer" className={appGhostBtn}>
            Stripe <LuExternalLink size={14} aria-hidden />
          </a>
        </>
      }
    />
  );

  if (failed || (data && !data.ok && data.reason === "error"))
    return (
      <>
        {header}
        <LoadError what="billing" onRetry={() => load(true)} />
      </>
    );

  if (data && !data.ok)
    return (
      <>
        {header}
        <div className={`${appCard} max-w-xl p-6`}>
          <h2 className="font-display text-xl font-bold text-text-primary">Connect Stripe to see billing</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-text-secondary">
            <li>In Stripe, open Developers → API keys and copy the secret key.</li>
            <li>
              In Vercel → jontri → Settings → Environment Variables, add <code className="font-mono text-accent-light">STRIPE_SECRET_KEY</code>.
            </li>
            <li>Redeploy, then come back here.</li>
          </ol>
        </div>
      </>
    );

  if (!data)
    return (
      <>
        {header}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`${appCard} h-28 animate-pulse motion-reduce:animate-none`} />
          ))}
        </div>
      </>
    );

  const s = data.stats;
  return (
    <>
      {header}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="Monthly revenue" value={formatUsd(s.mrr, { compact: true })} hint="Active subscriptions" />
        <Tile label="Collected this month" value={formatUsd(s.collectedThisMonth, { compact: true })} />
        <Tile
          label="Past due"
          value={formatUsd(s.pastDue.amount, { compact: true })}
          hint={`${s.pastDue.clients} client${s.pastDue.clients === 1 ? "" : "s"}`}
          tone={s.pastDue.amount > 0 ? "flagged" : undefined}
        />
        <Tile label="Avg. days to pay" value={s.avgDaysToPay ?? "—"} hint="Last 90 days" />
      </div>

      <section aria-labelledby="rev-h" className={`${appCard} mt-6 p-6`}>
        <h2 id="rev-h" className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">
          Revenue, last 12 months
        </h2>
        <div className="mt-3">
          <RevenueChart months={s.months} />
        </div>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="pd-h" className={`${appCard} p-5`}>
          <h2 id="pd-h" className="font-semibold text-text-primary">Past due</h2>
          {s.pastDueList.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">Nothing overdue.</p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">
              {s.pastDueList.map((p) => (
                <li key={p.invoiceId} className="flex items-center justify-between gap-2">
                  <span>
                    {who(p.customer, p.customerName)}
                    <span className="block text-xs text-[var(--app-red)]">{p.daysLate} days late</span>
                  </span>
                  <span className="text-right text-text-primary">
                    {formatUsd(p.amount)}
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className={`block rounded text-xs text-accent hover:underline ${focusRing}`}>
                        Invoice
                      </a>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="rn-h" className={`${appCard} p-5`}>
          <h2 id="rn-h" className="font-semibold text-text-primary">Renewals, next 30 days</h2>
          {s.renewals.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">No renewals coming up.</p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">
              {s.renewals.map((r) => (
                <li key={r.subId} className="flex items-center justify-between gap-2">
                  <span>
                    {who(r.customer, r.customerName)}
                    <span className="block text-xs text-text-muted">{day(r.at)}</span>
                  </span>
                  <span className="text-text-primary">{formatUsd(r.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="rp-h" className={`${appCard} p-5`}>
          <h2 id="rp-h" className="font-semibold text-text-primary">Recent payments</h2>
          {s.recent.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">No payments yet.</p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">
              {s.recent.map((r) => (
                <li key={r.invoiceId} className="flex items-center justify-between gap-2">
                  <span>
                    {who(r.customer, r.customerName)}
                    <span className="block text-xs text-text-muted">{day(r.paidAt)}</span>
                  </span>
                  <span className="text-accent">{formatUsd(r.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
