"use client";

import { useState } from "react";
import { primaryBtn, inputCls } from "@/components/site/ui";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Shown when setup is waiting on the client's website: saving it rebuilds what was waiting. */
export function AddWebsite({ token }: { token: string }) {
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/website`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ website: site }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setMsg("Thanks! We're building with your website now. We'll email you when it's ready.");
      } else setMsg(data.error || "Something went wrong. Please try again.");
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <label htmlFor="add-website" className="sr-only">Your website</label>
      <input
        id="add-website"
        type="text"
        inputMode="url"
        autoComplete="url"
        placeholder="yourbusiness.com"
        required
        disabled={done}
        value={site}
        onChange={(e) => setSite(e.target.value)}
        className={`${inputCls} sm:flex-1`}
      />
      <button type="submit" disabled={busy || done} className={`${primaryBtn} ${focusRing} sm:flex-shrink-0`}>
        {busy ? "Saving…" : "Add website"}
      </button>
      {msg && <p role="status" className="text-sm text-text-secondary sm:basis-full">{msg}</p>}
    </form>
  );
}
