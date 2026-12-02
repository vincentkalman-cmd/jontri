"use client";

import { useState } from "react";
import { LuCopy, LuCheck, LuExternalLink, LuChevronDown } from "react-icons/lu";
import { appCard, appPrimaryBtn, appGhostBtn, appInput, StatusPill, focusRing } from "@/components/app/ui";
import type { DomainView } from "@/lib/site-domain-actions";

const HELP: [string, string][] = [
  ["GoDaddy", "My Products → your domain → DNS → Add New Record. Delete any existing A record for @ first."],
  ["Namecheap", "Domain List → Manage → Advanced DNS → Add New Record. Remove the parking-page records."],
  ["Squarespace / Google Domains", "Domains → your domain → DNS → Custom records → Add record."],
  ["Cloudflare", "DNS → Records → Add record. Set Proxy status to DNS only (grey cloud), or it won't connect."],
];

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${text}`}
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        });
      }}
      className={`inline-flex h-11 w-11 flex-shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-secondary hover:bg-white/[.06] hover:text-text-primary active:scale-95 ${focusRing}`}
    >
      {done ? <LuCheck size={16} className="text-accent" /> : <LuCopy size={16} />}
    </button>
  );
}

/** Connect your domain: type it, copy the DNS records, check. Used by the portal (client) and the client detail panel (owner). */
export function DomainCard({ view: initial, base, canChange }: { view: DomainView; base: string; canChange: boolean }) {
  const [view, setView] = useState(initial);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"" | "connect" | "check" | "remove">("");
  const [msg, setMsg] = useState("");

  async function go(kind: "connect" | "check" | "remove") {
    setBusy(kind);
    setMsg("");
    try {
      const res = await fetch(kind === "check" ? `${base}/check` : base, {
        method: kind === "remove" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: kind === "connect" ? JSON.stringify({ domain: input }) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) setMsg("Give it a few seconds, then check again.");
      else if (!res.ok) setMsg(data.error || "Something went wrong. Please try again.");
      else {
        setView(data.view);
        setInput("");
      }
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  const tone = view.status === "verified" ? "ok" : view.status === "error" ? "flagged" : "waiting";
  const label = view.status === "verified" ? "Connected" : view.status === "error" ? "Problem" : "Waiting for DNS";

  return (
    <section aria-labelledby="domain-h" className={`${appCard} mt-4 p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="domain-h" className="font-semibold text-text-primary">
          {view.domain ? "Your domain" : "Connect your domain"}
        </h3>
        {view.liveUrl && (
          <a href={view.liveUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 rounded text-sm text-accent hover:underline ${focusRing}`}>
            {view.liveUrl.replace(/^https:\/\//, "")} <LuExternalLink size={14} aria-hidden />
          </a>
        )}
      </div>

      {!view.domain ? (
        <>
          <p className="mt-1 text-sm text-text-secondary">Already own a domain, like yourbusiness.com? Add it here and we&apos;ll show you the two settings to change.</p>
          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (input.trim()) void go("connect");
            }}
          >
            <label htmlFor="domain-input" className="sr-only">
              Your domain
            </label>
            <input id="domain-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="yourbusiness.com" autoComplete="off" spellCheck={false} className={`${appInput} sm:flex-1`} />
            <button type="submit" disabled={Boolean(busy) || !input.trim()} className={appPrimaryBtn}>
              {busy === "connect" ? "Connecting…" : "Connect"}
            </button>
          </form>
        </>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-text-primary">{view.domain}</span>
            <StatusPill tone={tone}>{label}</StatusPill>
          </div>
          {view.reason && (
            <p className="mt-2 text-sm text-text-secondary" role="status">
              {view.reason}
            </p>
          )}
          {view.status !== "verified" && (
            <>
              <p className="mt-4 text-sm text-text-secondary">Add these records where you bought your domain. Changes can take a few minutes to a few hours.</p>
              {/* Stacked rows (not a table) so the value and its copy button fit on a phone. */}
              <ul className="mt-2 divide-y divide-white/[.06] rounded-xl bg-bg-primary/50 px-3 text-sm shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                {view.records.map((r) => (
                  <li key={`${r.type}-${r.name}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                    <span className="w-16 text-xs uppercase tracking-wide text-text-muted">
                      Type <span className="block font-mono text-sm normal-case tracking-normal text-text-primary">{r.type}</span>
                    </span>
                    <span className="w-20 text-xs uppercase tracking-wide text-text-muted">
                      Name <span className="block font-mono text-sm normal-case tracking-normal text-text-primary">{r.name}</span>
                    </span>
                    <span className="flex min-w-0 flex-1 basis-48 items-center gap-1 text-xs uppercase tracking-wide text-text-muted">
                      <span className="min-w-0">
                        Value <span className="block break-all font-mono text-sm normal-case tracking-normal text-text-primary">{r.value}</span>
                      </span>
                      <Copy text={r.value} />
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 space-y-1">
                {HELP.map(([who, how]) => (
                  <details key={who} className="group rounded-lg bg-white/[.02] px-3">
                    <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between text-sm text-text-secondary hover:text-text-primary ${focusRing}`}>
                      {who}
                      <LuChevronDown size={16} aria-hidden className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <p className="pb-3 text-sm text-text-secondary">{how}</p>
                  </details>
                ))}
              </div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {view.status !== "verified" && (
              <button type="button" onClick={() => go("check")} disabled={Boolean(busy)} className={appPrimaryBtn}>
                {busy === "check" ? "Checking…" : "Check now"}
              </button>
            )}
            {(canChange || !view.domainLive) && (
              <button type="button" onClick={() => go("remove")} disabled={Boolean(busy)} className={appGhostBtn}>
                {busy === "remove" ? "Removing…" : "Remove domain"}
              </button>
            )}
          </div>
        </>
      )}
      {msg && (
        <p role="alert" className="mt-3 text-sm text-[var(--app-red)]">
          {msg}
        </p>
      )}
    </section>
  );
}
