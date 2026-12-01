"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader, Tile, LoadError, StatusPill, appCard, appPrimaryBtn, focusRing, type Tone } from "@/components/app/ui";
import { shortDate } from "@/lib/app-format";
import { WORKER_KINDS, type WorkerRow, type WorkerStatus, type WorkerNode } from "@/lib/workforce";
import { useDashboard } from "../_components/DashboardShell";
import { WorkforceMap } from "./WorkforceMap";

type Data = {
  rows: WorkerRow[];
  summary: { running: number; healthy: number; health: number | null; nodes: WorkerNode[] };
  conversations: { chats: number; calls: number };
  nextAudit: number;
};
const STATUS: Record<WorkerStatus, { tone: Tone; label: string }> = {
  healthy: { tone: "ok", label: "Healthy" },
  needs_setup: { tone: "waiting", label: "Needs setup" },
  flagged: { tone: "flagged", label: "Flagged" },
  building: { tone: "idle", label: "Building" },
  paused: { tone: "idle", label: "Paused" },
};
const SINGULAR: Record<string, string> = { chatbot: "Chatbot", "voice-agent": "AI receptionist", website: "Website", "seo-audit": "SEO audit", "ai-seo": "AI search report" };

export default function WorkforcePage() {
  const { openNewClient } = useDashboard();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/dashboard/workforce");
      if (!r.ok) throw new Error();
      setData(await r.json());
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const header = <PageHeader title="Workforce" subtitle="Every AI worker you run, and whether it passed its weekly check." />;
  if (failed)
    return (
      <>
        {header}
        <LoadError what="your workforce" onRetry={load} />
      </>
    );
  if (!data)
    return (
      <>
        {header}
        <div className={`${appCard} h-96 animate-pulse motion-reduce:animate-none`} />
      </>
    );
  if (data.rows.length === 0)
    return (
      <>
        {header}
        <div className={`${appCard} p-8 text-center`}>
          <p className="text-text-secondary">No AI workers yet.</p>
          <button type="button" onClick={openNewClient} className={`${appPrimaryBtn} mt-4`}>
            New client
          </button>
        </div>
      </>
    );

  const rows = filter ? data.rows.filter((r) => r.service === filter) : data.rows;
  const next = new Date(data.nextAudit);
  return (
    <>
      {header}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="AI workers running" value={data.summary.running} />
        <Tile
          label="Health"
          value={data.summary.health === null ? "—" : `${data.summary.health}%`}
          hint={`${data.summary.healthy} of ${data.summary.running} passed`}
          tone={data.summary.health !== null && data.summary.health < 100 ? "waiting" : undefined}
        />
        <Tile
          label="Conversations this week"
          value={data.conversations.chats + data.conversations.calls}
          hint={`${data.conversations.chats} chats · ${data.conversations.calls} calls as of last audit`}
        />
        <Tile
          label="Next weekly audit"
          value={next.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
          hint={next.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
        />
      </div>

      <section aria-label="Workforce map" className={`${appCard} mt-6 p-6`}>
        <WorkforceMap nodes={data.summary.nodes} health={data.summary.health} selected={filter} onSelect={setFilter} />
      </section>

      <section aria-labelledby="wl-h" className={`${appCard} mt-6 p-5`}>
        <div className="flex items-center justify-between">
          <h2 id="wl-h" className="font-semibold text-text-primary">
            {filter ? WORKER_KINDS.find((k) => k.key === filter)?.label : "All workers"}
          </h2>
          {filter && (
            <button type="button" onClick={() => setFilter(null)} className={`min-h-11 cursor-pointer rounded-lg px-3 text-sm text-accent hover:underline active:opacity-80 ${focusRing}`}>
              Show all
            </button>
          )}
        </div>
        <ul className="mt-2 divide-y divide-white/[.05]">
          {rows.map((r) => (
            <li key={`${r.slug}-${r.service}`} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm ${r.status === "paused" ? "opacity-50" : ""}`}>
              <Link href={`/dashboard/clients?client=${encodeURIComponent(r.slug)}`} className={`min-w-0 flex-1 rounded ${focusRing}`}>
                <span className="font-medium text-text-primary hover:underline">{r.business}</span> <span className="text-text-secondary">· {SINGULAR[r.service] || r.service}</span>
              </Link>
              <span className="w-full text-xs text-text-muted sm:w-auto">
                {r.lastCheck ? `${r.lastCheck.detail} · ${shortDate(r.lastCheck.weekStart + "T00:00:00Z")}` : "Not checked yet"}
              </span>
              <StatusPill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusPill>
              {r.status === "flagged" && (
                <Link href="/dashboard/review" className={`rounded text-xs text-accent hover:underline ${focusRing}`}>
                  See alert
                </Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
