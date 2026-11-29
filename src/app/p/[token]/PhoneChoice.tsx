"use client";

import { useState } from "react";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const OPTIONS = [
  { key: "keep", title: "Keep my current number", sub: "Forward your existing line to the AI. Customers dial the number they know." },
  { key: "new", title: "Get a new number", sub: "Use a new AI number as your business line." },
] as const;

/** After the voice agent is approved: keep the current number (forward it) or get a new one. Nothing is bought here. */
export function PhoneChoice({ token, initial }: { token: string; initial?: "keep" | "new" }) {
  const [choice, setChoice] = useState<"keep" | "new" | undefined>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function pick(c: "keep" | "new") {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/phone-choice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice: c }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMsg(data.error || "Something went wrong. Please try again.");
      else {
        setChoice(c);
        setMsg("Got it. We'll set up your AI number and email you when it's ready.");
      }
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 bg-bg-primary/50 border border-border rounded-lg p-4">
      <p className="text-sm font-semibold text-text-primary">How should calls reach your AI receptionist?</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {OPTIONS.map((o) => {
          const on = choice === o.key;
          return (
            <button
              key={o.key}
              type="button"
              disabled={busy}
              aria-pressed={on}
              onClick={() => pick(o.key)}
              className={`min-h-11 rounded-xl px-4 py-3 text-left cursor-pointer transition-[background-color,box-shadow,opacity] duration-200 active:opacity-80 disabled:opacity-60 disabled:cursor-wait ${focusRing} ${
                on ? "bg-accent/15 shadow-[inset_0_0_0_2px_var(--color-accent)]" : "bg-white/[.03] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] hover:bg-white/[.06]"
              }`}
            >
              <span className="block text-sm font-semibold text-text-primary">{o.title}</span>
              <span className="mt-0.5 block text-xs text-text-muted">{o.sub}</span>
            </button>
          );
        })}
      </div>
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </div>
  );
}
