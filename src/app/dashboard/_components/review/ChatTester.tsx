"use client";

import { useState } from "react";

type Msg = { role: "user" | "assistant"; content: string };
const field = "flex-1 bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold bg-accent text-accent-ink hover:bg-accent-light active:opacity-80 disabled:opacity-50 cursor-pointer transition-[background-color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Talk to a client's chatbot exactly as their website visitors will. */
export function ChatTester({ slug }: { slug: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message) return;
    const history = msgs;
    setMsgs([...history, { role: "user", content: message }]);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json", "x-jontri-test": "1" }, body: JSON.stringify({ slug, message, history }) });
      const data = await res.json().catch(() => ({}));
      const reply = typeof data.reply === "string" ? data.reply : data.error || "No reply.";
      setMsgs((m) => [...m, { role: "assistant", content: reply }]);
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Couldn't reach the chatbot." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-bg-primary/40 p-3">
      <div className="max-h-64 overflow-y-auto space-y-2 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-text-muted">Ask it something a customer would.</p>}
        {msgs.map((m, i) => (
          <p key={i} className={m.role === "user" ? "text-text-primary" : "text-text-secondary"}>
            <span className="font-semibold">{m.role === "user" ? "You: " : "Bot: "}</span>
            {m.content}
          </p>
        ))}
      </div>
      <form onSubmit={send} className="mt-2 flex gap-2">
        <label htmlFor={`chat-${slug}`} className="sr-only">Message</label>
        <input id={`chat-${slug}`} value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder="Do you offer free estimates?" />
        <button type="submit" disabled={busy || !text.trim()} className={btn}>{busy ? "…" : "Send"}</button>
      </form>
    </div>
  );
}
