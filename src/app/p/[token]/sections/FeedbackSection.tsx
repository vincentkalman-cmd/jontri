"use client";

import { useState } from "react";
import { appCard, appPrimaryBtn, appGhostBtn, appInput } from "@/components/app/ui";
import type { Stage } from "@/lib/lifecycle";

/** Approve and go live (review stage) or ask for changes (review and live). */
export function FeedbackSection({ token, stage, onStage }: { token: string; stage: Stage; onStage: (s: Stage) => void }) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState<"" | "approve" | "changes">("");
  const [message, setMessage] = useState("");

  async function send(action: "approve" | "changes") {
    if (action === "changes" && !note.trim()) {
      setMessage("Tell us what you'd like changed.");
      return;
    }
    setSending(action);
    setMessage("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error || "Something went wrong. Please try again.");
        return;
      }
      setNote("");
      setMessage(action === "approve" ? "Approved. Your AI crew is live." : "Got it. We'll make the changes and let you know.");
      onStage(data.stage);
    } catch {
      setMessage("Couldn't reach us. Check your connection and try again.");
    } finally {
      setSending("");
    }
  }

  if (stage !== "review" && stage !== "live") {
    return message ? (
      <p role="status" className="text-center text-sm text-text-secondary">
        {message}
      </p>
    ) : null;
  }

  return (
    <section aria-labelledby="review-h" className={`${appCard} p-6`}>
      <h2 id="review-h" className="mb-2 font-display text-2xl font-bold text-text-primary">
        {stage === "review" ? "Ready for your review" : "Want something changed?"}
      </h2>
      <label htmlFor="fb-note" className="mb-2 block text-sm text-text-secondary">
        Notes for the Jontri team{stage === "review" ? " (optional when approving)" : ""}
      </label>
      <textarea id="fb-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className={appInput} />
      <div className="mt-4 flex flex-wrap gap-3">
        {stage === "review" && (
          <button type="button" onClick={() => send("approve")} disabled={Boolean(sending)} className={appPrimaryBtn}>
            {sending === "approve" ? "Approving…" : "Approve and go live"}
          </button>
        )}
        <button type="button" onClick={() => send("changes")} disabled={Boolean(sending)} className={appGhostBtn}>
          {sending === "changes" ? "Sending…" : "Request changes"}
        </button>
      </div>
      {message && (
        <p role="status" className="mt-3 text-sm text-text-secondary">
          {message}
        </p>
      )}
    </section>
  );
}
