"use client";

import { FormEvent, useState } from "react";

/** Demo lab tab: request a redesign of the site typed in the lab's URL bar; the link arrives by email. */
export function WebsitePanel({ site }: { site: string }) {
  const [email, setEmail] = useState("");
  const [fax, setFax] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  const target = site.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state === "sending") return;
    if (!target) {
      setError("Enter your website in the box above first.");
      setState("error");
      return;
    }
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/mockup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target, email, companyFax: fax }),
      });
      if (res.ok) return setState("sent");
      const d = await res.json().catch(() => ({}));
      setError(res.status === 429 && d.error === "Too many requests" ? "Too many tries. Please wait a few minutes." : d.error || "Couldn't start your mockup. Please try again.");
      setState("error");
    } catch {
      setError("Couldn't start your mockup. Please try again.");
      setState("error");
    }
  }

  if (state === "sent") {
    return (
      <div className="empty">
        <p className="okmsg" role="status" style={{ margin: 0 }}>
          ✓ Your redesign of {target} is being built. We&apos;ll email you a private link in about 2 minutes.
        </p>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 620, margin: "0 auto", textAlign: "center", padding: "var(--s6) 0" }}>
      <h3 className="display" style={{ fontSize: 24, margin: 0 }}>
        {target ? <>See {target}, redesigned.</> : "See your website, redesigned."}
      </h3>
      <p style={{ color: "var(--mute)", margin: "var(--s3) 0 0", lineHeight: 1.6 }}>
        We&apos;ll rebuild your homepage with your real content, no made-up reviews or stock filler, and email you a private link to view it.
      </p>
      <form className="gate" onSubmit={submit} style={{ position: "relative", justifyContent: "center" }}>
        <label className="sr-only" htmlFor="mk-email">Email</label>
        <input id="mk-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@business.com" autoComplete="email" maxLength={254} />
        <div aria-hidden style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label htmlFor="mk-company-fax">Company fax</label>
          <input id="mk-company-fax" tabIndex={-1} autoComplete="off" value={fax} onChange={(e) => setFax(e.target.value)} />
        </div>
        <button className="btn btn-sig" disabled={state === "sending"}>
          {state === "sending" ? "Starting…" : "Build my new website →"}
        </button>
        {state === "error" && (
          <p className="err" role="alert" style={{ flexBasis: "100%", margin: 0 }}>
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
