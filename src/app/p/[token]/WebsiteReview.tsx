"use client";

import { useState } from "react";
import { primaryBtn, ghostBtn } from "@/components/site/ui";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Client's website review: preview, then approve or ask for changes (changes go back to Jontri first). */
export function WebsiteReview({ token, previewUrl, siteStatus }: { token: string; previewUrl: string; siteStatus: string }) {
  const [status, setStatus] = useState(siteStatus);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  async function send(action: "approve" | "changes") {
    if (action === "changes" && !note.trim()) {
      setMsg("Tell us what you'd like changed.");
      return;
    }
    setBusy(action);
    setMsg("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/website-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMsg(data.error || "Something went wrong. Please try again.");
      else {
        setStatus(data.siteStatus);
        setAsking(false);
        setNote("");
      }
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="mt-4 bg-bg-primary/50 border border-border rounded-lg p-4">
      <a href={previewUrl} target="_blank" rel="noopener" className={`${primaryBtn} ${focusRing} w-full sm:w-auto`}>
        Preview your new website ↗
      </a>
      {status === "client_review" && (
        <>
          <p className="mt-3 text-sm text-text-secondary">Click through every page. When you&apos;re happy, approve it and we&apos;ll get it ready for your domain.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={Boolean(busy)} onClick={() => send("approve")} className={`${primaryBtn} ${focusRing}`}>
              {busy === "approve" ? "Saving…" : "Approve my website"}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => setAsking((a) => !a)} aria-expanded={asking} className={`${ghostBtn} ${focusRing}`}>
              Request changes
            </button>
          </div>
          {asking && (
            <div className="mt-3">
              <label htmlFor="site-note" className="block text-sm font-medium text-text-secondary mb-2">What would you like changed?</label>
              <textarea id="site-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} className="w-full rounded-xl bg-bg-primary px-4 py-3 text-text-primary shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14)] focus:shadow-[inset_0_0_0_2px_var(--color-accent)] outline-none" placeholder="For example: use more photos of our trucks, and make the headline shorter." />
              <button type="button" disabled={Boolean(busy) || !note.trim()} onClick={() => send("changes")} className={`${primaryBtn} ${focusRing} mt-2`}>
                {busy === "changes" ? "Sending…" : "Send my changes"}
              </button>
            </div>
          )}
        </>
      )}
      {status === "changes" && <p className="mt-3 text-sm text-text-secondary" role="status">We&apos;re making your changes. We&apos;ll email you when the new version is ready.</p>}
      {status === "client_approved" && <p className="mt-3 text-sm text-text-secondary" role="status">Approved! Next we&apos;ll connect it to your domain.</p>}
      {msg && <p role="alert" className="mt-2 text-sm text-[#FF9B8A]">{msg}</p>}
    </div>
  );
}
