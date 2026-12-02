"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LuTriangleAlert, LuCircleX, LuCreditCard, LuWrench, LuArrowRight, LuGlobe } from "react-icons/lu";
import { Tile, LoadError, appCard, focusRing } from "@/components/app/ui";
import { greeting, formatUsd, relativeDays } from "@/lib/app-format";
import type { AttentionItem, Activity } from "@/lib/dashboard-home";

type Block<T> = { ok: true; data: T } | { ok: false; error?: string; reason?: string };
type Home = {
  clients: Block<{ active: number; total: number }>;
  revenue: Block<{ mrr: number; testMode: boolean }>;
  waiting: Block<number>;
  conversations: Block<{ chats: number; calls: number; forms: number }>;
  attention: Block<AttentionItem[]>;
  activity: Block<Activity[]>;
};
const ICON = { failed: LuCircleX, alert: LuTriangleAlert, past_due: LuCreditCard, needs_setup: LuWrench, dns: LuGlobe };
const TONE = { failed: "text-[var(--app-red)]", alert: "text-[var(--app-red)]", past_due: "text-[var(--app-amber)]", needs_setup: "text-[var(--app-amber)]", dns: "text-[var(--app-amber)]" };

export function HomeView() {
  const [home, setHome] = useState<Home | null>(null);
  const [failed, setFailed] = useState(false);
  const [hello, setHello] = useState({ greet: "Welcome back", date: "" });
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/dashboard/home");
      if (!r.ok) throw new Error();
      setHome(await r.json());
      setNow(Date.now());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // Greeting uses the owner's own clock, so it is set after the page reaches the browser.
  useEffect(() => {
    const d = new Date();
    const id = window.setTimeout(() => setHello({ greet: greeting(d.getHours()), date: d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) }), 0);
    return () => window.clearTimeout(id);
  }, []);

  const dash = <span className="text-text-muted">—</span>;
  const miss = <span className="text-[var(--app-red)]">couldn&apos;t load</span>;

  return (
    <>
      <section className={`${appCard} relative mb-6 overflow-hidden p-6 sm:p-10`}>
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 opacity-40 sm:right-16 sm:top-1/2 sm:h-36 sm:w-36 sm:-translate-y-1/2 lg:h-40 lg:w-40 sm:opacity-100"
        >
          {/* Halo, then the orb itself (breathing via .app-orb; off for reduced motion). */}
          <div className="absolute -inset-10 rounded-full bg-[radial-gradient(circle,rgba(53,224,194,0.28),rgba(62,224,143,0.08)_45%,transparent_70%)]" />
          <div className="app-orb absolute inset-0 rounded-full bg-[radial-gradient(circle_at_35%_30%,#d9fff6_0%,#9cf1e1_14%,#35e0c2_38%,#128f78_68%,#06372e_100%)] shadow-[0_0_80px_10px_rgba(53,224,194,0.35),inset_-18px_-22px_40px_rgba(2,26,21,0.55)]" />
        </div>
        <p className="relative font-mono text-xs uppercase tracking-[0.08em] text-accent">{hello.date || " "}</p>
        <h1 className="relative mt-3 font-display text-4xl font-extrabold tracking-[-0.04em] text-text-primary sm:text-5xl">{hello.greet}, Vince.</h1>
        <p className="relative mt-2 text-text-secondary">Here&apos;s how your AI crew is doing.</p>
      </section>

      {failed && (
        <div className="mb-6">
          <LoadError what="your home page" onRetry={load} />
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile
          label="Active clients"
          value={!home ? dash : home.clients.ok ? home.clients.data.active : dash}
          hint={!home ? undefined : home.clients.ok ? `of ${home.clients.data.total} total` : miss}
          href="/dashboard/clients"
        />
        <Tile
          label="Monthly revenue"
          value={!home ? dash : home.revenue.ok ? formatUsd(home.revenue.data.mrr, { compact: true }) : dash}
          hint={!home ? undefined : home.revenue.ok ? (home.revenue.data.testMode ? "Stripe test mode" : "Active subscriptions") : home.revenue.reason === "no_key" ? "Connect Stripe" : miss}
          href="/dashboard/billing"
        />
        <Tile
          label="Waiting on you"
          value={!home ? dash : home.waiting.ok ? home.waiting.data : dash}
          hint={!home ? undefined : home.waiting.ok ? "Drafts + audit alerts" : miss}
          href="/dashboard/review"
          tone={home?.waiting.ok && home.waiting.data > 0 ? "waiting" : undefined}
        />
        <Tile
          label="Conversations this week"
          value={!home ? dash : home.conversations.ok ? home.conversations.data.chats + home.conversations.data.calls + home.conversations.data.forms : dash}
          hint={!home ? undefined : home.conversations.ok ? `${home.conversations.data.chats} chats · ${home.conversations.data.calls} calls · ${home.conversations.data.forms} messages` : miss}
          href="/dashboard/workforce"
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <section aria-labelledby="att-h" className={`${appCard} p-5 lg:col-span-3`}>
          <h2 id="att-h" className="font-semibold text-text-primary">Needs attention</h2>
          {!home ? (
            <p className="mt-3 text-sm text-text-muted">Loading…</p>
          ) : !home.attention.ok ? (
            <p className="mt-3 text-sm">{miss}</p>
          ) : home.attention.data.length === 0 ? (
            <p className="mt-3 text-sm text-text-secondary">All clear. Nothing needs you right now.</p>
          ) : (
            <ul className="mt-2 divide-y divide-white/[.05]">
              {home.attention.data.map((a, i) => {
                const Icon = ICON[a.kind];
                return (
                  <li key={i}>
                    <Link href={a.href} className={`group flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1 py-2.5 text-sm hover:bg-white/[.03] active:opacity-80 ${focusRing}`}>
                      <Icon size={18} aria-hidden className={`flex-shrink-0 ${TONE[a.kind]}`} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-text-primary">{a.business}</span> <span className="text-text-secondary">· {a.text}</span>
                      </span>
                      <LuArrowRight size={16} aria-hidden className="flex-shrink-0 text-text-muted transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="act-h" className={`${appCard} p-5 lg:col-span-2`}>
          <h2 id="act-h" className="font-semibold text-text-primary">Recent activity</h2>
          {!home ? (
            <p className="mt-3 text-sm text-text-muted">Loading…</p>
          ) : !home.activity.ok ? (
            <p className="mt-3 text-sm">{miss}</p>
          ) : home.activity.data.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">No activity yet.</p>
          ) : (
            <ol className="mt-3 space-y-3">
              {home.activity.data.map((a, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-accent shadow-[0_0_10px_rgba(53,224,194,0.8)]" aria-hidden />
                  <span className="min-w-0">
                    <span className="text-text-primary">{a.business}</span> <span className="text-text-secondary">{a.text}</span>
                    <span className="block text-xs text-text-muted">{relativeDays(a.at, now)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
