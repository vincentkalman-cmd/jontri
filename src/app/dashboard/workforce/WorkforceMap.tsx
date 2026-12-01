"use client";

import { LuMessagesSquare, LuPhoneCall, LuGlobe, LuSearch, LuSparkles } from "react-icons/lu";
import type { IconType } from "react-icons";
import { focusRing } from "@/components/app/ui";
import type { WorkerNode } from "@/lib/workforce";

const ICONS: Record<string, IconType> = { chatbot: LuMessagesSquare, "voice-agent": LuPhoneCall, website: LuGlobe, "seo-audit": LuSearch, "ai-seo": LuSparkles };
const STROKE = { ok: "#35e0c2", waiting: "#f2b24c", flagged: "#ff7a6b", idle: "rgba(53,224,194,0.28)" };

function NodeButton({ n, selected, onSelect, className = "" }: { n: WorkerNode; selected: boolean; onSelect: (k: string | null) => void; className?: string }) {
  const Icon = ICONS[n.key];
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(selected ? null : n.key)}
      className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-[var(--app-raised)] px-4 py-3 text-left transition-[transform,opacity] duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] hover:-translate-y-0.5 active:scale-[.98] motion-reduce:transition-none ${focusRing} ${className}`}
      style={{ boxShadow: `inset 0 0 0 1px ${selected ? STROKE.ok : "rgba(255,255,255,0.08)"}, 0 0 28px -10px ${STROKE[n.tone]}` }}
    >
      <span
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-white/[.04]"
        style={{ color: n.tone === "idle" ? "#7f8c85" : STROKE[n.tone] }}
      >
        <Icon size={18} aria-hidden />
      </span>
      <span>
        <span className="block text-sm font-semibold text-text-primary">{n.label}</span>
        <span className="block text-xs text-text-secondary">
          {n.running} running · {n.healthy} healthy
          {n.waiting ? ` · ${n.waiting} waiting` : ""}
          {n.flagged ? ` · ${n.flagged} flagged` : ""}
        </span>
      </span>
    </button>
  );
}

/** Centre health ring with one node per kind of AI worker (desktop); a stack of node cards on phones. */
export function WorkforceMap({ nodes, health, selected, onSelect }: { nodes: WorkerNode[]; health: number | null; selected: string | null; onSelect: (k: string | null) => void }) {
  const R = 190;
  const pos = nodes.map((_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / nodes.length;
    return { x: 280 + R * Math.cos(a), y: 240 + R * Math.sin(a) };
  });
  const circ = 2 * Math.PI * 64;
  const ring = health ?? 0;
  return (
    <>
      <div className="relative mx-auto hidden h-[480px] w-[560px] md:block">
        <svg aria-hidden width="560" height="480" className="absolute inset-0">
          <defs>
            <radialGradient id="wf-core" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#35e0c2" stopOpacity=".35" />
              <stop offset="100%" stopColor="#35e0c2" stopOpacity="0" />
            </radialGradient>
          </defs>
          {pos.map((p, i) => (
            <line key={i} x1="280" y1="240" x2={p.x} y2={p.y} stroke={STROKE[nodes[i].tone]} strokeWidth={nodes[i].tone === "idle" ? 1.25 : 2} strokeDasharray={nodes[i].tone === "idle" ? "3 7" : "6 5"} style={nodes[i].tone === "idle" ? undefined : { filter: `drop-shadow(0 0 4px ${STROKE[nodes[i].tone]})` }} />
          ))}
          <circle cx="280" cy="240" r="110" fill="url(#wf-core)" />
          <circle cx="280" cy="240" r="64" fill="#040907" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
          <circle
            cx="280"
            cy="240"
            r="64"
            fill="none"
            stroke="#35e0c2"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${(ring / 100) * circ} ${circ}`}
            transform="rotate(-90 280 240)"
            style={{ filter: "drop-shadow(0 0 8px rgba(53,224,194,0.8))" }}
          />
        </svg>
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
          <p className="font-display text-3xl font-extrabold text-text-primary">{health === null ? "—" : `${health}%`}</p>
          <p className="text-[11px] uppercase tracking-[0.08em] text-text-muted">healthy</p>
        </div>
        {nodes.map((n, i) => (
          <div key={n.key} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: pos[i].x, top: pos[i].y }}>
            <NodeButton n={n} selected={selected === n.key} onSelect={onSelect} className="w-52" />
          </div>
        ))}
      </div>
      <div className="grid gap-3 md:hidden">
        <p className="text-center font-display text-3xl font-extrabold text-text-primary">
          {health === null ? "—" : `${health}%`} <span className="text-sm font-medium text-text-muted">healthy</span>
        </p>
        {nodes.map((n) => (
          <NodeButton key={n.key} n={n} selected={selected === n.key} onSelect={onSelect} />
        ))}
      </div>
    </>
  );
}
