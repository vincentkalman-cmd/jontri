"use client";

import { useCallback, useEffect, useState } from "react";
import { appCard } from "@/components/app/ui";
import type { DraftCard } from "@/lib/review";
import type { AlertCard } from "@/lib/weekly-audit";
import type { PortalServiceView } from "@/lib/portal-view";
import { ChatTester } from "./ChatTester";
import { VoiceTester } from "./VoiceTester";

type Card = DraftCard & { view?: PortalServiceView; assistantId?: string; voiceTestable: boolean; previewUrl?: string };
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";
const KIND: Record<Card["kind"], { text: string; tone: string }> = {
  review: { text: "Ready to review", tone: "bg-accent/15 text-accent" },
  waiting: { text: "Waiting on client", tone: "bg-yellow-500/15 text-yellow-400" },
  failed: { text: "Build failed", tone: "bg-red-500/15 text-red-400" },
  rebuilding: { text: "Rebuilding…", tone: "bg-border text-text-muted" },
};
const SCORE_LABELS: Record<string, string> = { seo: "Google SEO", ai: "AI search", speed: "Speed & mobile", trust: "Trust signals" };

/** Owner's queue: every auto-built service waits here until approved. */
export function ReviewPanel({ onCountChange }: { onCountChange: (n: number) => void }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [alerts, setAlerts] = useState<AlertCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/review");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't load drafts.");
      const list: Card[] = d.cards || [];
      const alertList: AlertCard[] = d.alerts || [];
      setCards(list);
      setAlerts(alertList);
      onCountChange(list.filter((c) => c.kind === "review").length + alertList.length);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load drafts.");
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <p className="text-text-muted">Loading drafts…</p>;
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {cards.length === 0 && alerts.length === 0 && !error && <div className={`${appCard} p-8 text-center`}><p className="font-display text-xl font-bold text-text-primary">Nothing waiting on you</p><p className="mx-auto mt-2 max-w-md text-sm text-text-secondary">New client setups land here as drafts before the client sees them, and weekly audit problems show up here too.</p></div>}
      {alerts.map((a) => <AlertCardView key={`alert-${a.slug}-${a.weekStart}`} alert={a} onDone={load} />)}
      {cards.map((c) => <ReviewCard key={`${c.slug}/${c.service}`} card={c} onDone={load} />)}
    </div>
  );
}

function ReviewCard({ card: c, onDone }: { card: Card; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const k = KIND[c.kind];

  async function act(action: "approve" | "changes" | "rebuild") {
    setBusy(action);
    setMsg("");
    try {
      const r = await fetch(`/api/review/${encodeURIComponent(c.slug)}/${encodeURIComponent(c.service)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg(d.error || "Something went wrong.");
        return;
      }
      if (action === "approve" && d.emailed === false) setMsg("Approved, but the email to the client didn't send.");
      onDone();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy("");
    }
  }

  const v = c.view;
  return (
    <article className="bg-bg-card border border-border rounded-xl p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-text-primary">
            {c.label} · {c.business}
          </h3>
          {c.builtAt && <p className="text-xs text-text-muted">Built {new Date(c.builtAt).toLocaleString()}</p>}
        </div>
        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${k.tone}`}>{k.text}</span>
      </header>

      {c.kind !== "review" && c.detail && <p className="mt-3 text-sm text-text-secondary">{c.detail}</p>}

      {c.kind === "review" && (
        <div className="mt-4 space-y-3">
          {c.service === "chatbot" && <ChatTester slug={c.slug} />}
          {c.service === "website" && c.previewUrl && (
            <a href={c.previewUrl} target="_blank" rel="noopener" className={`${btn} inline-flex items-center border border-border text-text-secondary hover:text-text-primary`}>
              Open preview ↗
            </a>
          )}
          {c.service === "voice-agent" &&
            (c.voiceTestable && c.assistantId ? (
              <VoiceTester assistantId={c.assistantId} />
            ) : (
              <p className="text-sm text-text-muted">This agent uses the client&apos;s own Vapi account. Test by phone after a number is set up.</p>
            ))}
          {v?.scores && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {Object.entries(v.scores).map(([key, n]) => (
                <div key={key} className="rounded-lg border border-border p-2">
                  <dt className="text-xs text-text-muted">{SCORE_LABELS[key] || key}</dt>
                  <dd className="text-lg font-bold text-text-primary">{n}</dd>
                </div>
              ))}
            </dl>
          )}
          {typeof v?.aiScore === "number" && (
            <p className="text-sm text-text-primary">
              AI search visibility: <strong>{v.aiScore}/10</strong>
            </p>
          )}
          {v?.fixes && v.fixes.length > 0 && (
            <ol className="list-decimal pl-5 space-y-1 text-sm text-text-secondary">
              {v.fixes.map((f, i) => (
                <li key={i}>
                  <strong className="text-text-primary">{f.label}:</strong> {f.fix}
                </li>
              ))}
            </ol>
          )}
          {v?.recommendations && v.recommendations.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-sm text-text-secondary">
              {v.recommendations.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
          {c.detail && <p className="text-xs text-text-muted">{c.detail}</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {c.kind === "review" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => act("approve")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "approve" ? "Sending…" : "Approve & send"}
          </button>
        )}
        {c.kind === "review" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => setAsking((a) => !a)} aria-expanded={asking} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>
            Request changes
          </button>
        )}
        {c.kind === "failed" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => act("rebuild")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "rebuild" ? "Starting…" : "Rebuild"}
          </button>
        )}
        {c.kind === "rebuilding" && (
          <>
            <button type="button" onClick={onDone} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>
              Refresh
            </button>
            {/* A rebuild that died with its server function stays "Rebuilding…"; let the owner restart it. */}
            <button type="button" disabled={Boolean(busy)} onClick={() => act("rebuild")} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>
              {busy === "rebuild" ? "Starting…" : "Rebuild"}
            </button>
          </>
        )}
      </div>

      {asking && (
        <div className="mt-3">
          <label htmlFor={`note-${c.slug}-${c.service}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">
            What should change? (saved as a standing instruction)
          </label>
          <textarea
            id={`note-${c.slug}-${c.service}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={3}
            className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
            placeholder="Never quote prices; always offer a free estimate."
          />
          <button type="button" disabled={Boolean(busy) || !note.trim()} onClick={() => act("changes")} className={`${btn} mt-2 bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "changes" ? "Sending…" : "Send back to the AI"}
          </button>
        </div>
      )}
      {msg && (
        <p role="status" className="mt-2 text-sm text-text-secondary">
          {msg}
        </p>
      )}
    </article>
  );
}

function AlertCardView({ alert: a, onDone }: { alert: AlertCard; onDone: () => void }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  async function act(action: "recheck" | "send") {
    setBusy(action);
    setMsg("");
    try {
      const r = await fetch(`/api/review/alerts/${encodeURIComponent(a.slug)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, weekStart: a.weekStart }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg(d.error || "Something went wrong.");
      else if (action === "recheck" && d.status === "attention") setMsg("Still failing. Check the details above.");
      else if (action === "send" && d.stale) setMsg("That was an earlier week's summary, so it was cleared instead of sent.");
      else if (action === "send" && d.sent === false) setMsg("Couldn't send the summary email. The alert stays so you can try again.");
      onDone();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy("");
    }
  }
  return (
    <article className="bg-bg-card border border-red-500/30 rounded-xl p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-text-primary">Weekly audit · {a.business}</h3>
          <p className="text-xs text-text-muted">Week of {a.weekStart} · summary held until this is fixed</p>
        </div>
        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-500/15 text-red-400">Needs attention</span>
      </header>
      <ul className="mt-3 list-disc pl-5 space-y-1 text-sm text-text-secondary">
        {a.problems.map((p, i) => <li key={i}>{p}</li>)}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(busy)} onClick={() => act("recheck")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>{busy === "recheck" ? "Checking… (up to a minute)" : "Recheck"}</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => act("send")} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>{busy === "send" ? "Sending…" : "Send summary anyway"}</button>
      </div>
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </article>
  );
}
