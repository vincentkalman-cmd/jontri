"use client";

import { FormEvent, useState } from "react";

export function MockupLab() {
  const [url, setUrl] = useState("");
  const [email, setEmail] = useState("");
  const [fax, setFax] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state === "sending") return;
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/mockup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, email, companyFax: fax }),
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

  return (
    <section className="lab lab-mockup" id="mockup">
      <div className="wrap">
        <div className="reveal" style={{ textAlign: "center" }}>
          <span className="kicker">Website design</span>
          <h2 className="display h">See your website, redesigned.</h2>
          <p className="lede" style={{ margin: "0 auto" }}>
            Enter your website and email. We&apos;ll rebuild your homepage with your real content and email you a private link.
          </p>
        </div>
        <div className="lab-box reveal">
          {state === "sent" ? (
            <p className="okmsg" style={{ padding: "var(--s6)", margin: 0 }} role="status">
              ✓ Your redesign is being built. We&apos;ll email you a private link in about 2 minutes.
            </p>
          ) : (
            <form className="urlbar" onSubmit={submit} style={{ borderBottom: 0, position: "relative" }}>
              <label className="in">
                <span aria-hidden>https://</span>
                <span className="sr-only">Your website</span>
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="yourbusiness.com" inputMode="url" autoComplete="url" maxLength={300} required />
              </label>
              <label className="in in-email">
                <span className="sr-only">Your email</span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@business.com" autoComplete="email" maxLength={254} required />
              </label>
              <div aria-hidden style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
                <label htmlFor="mk-company-fax">Company fax</label>
                <input id="mk-company-fax" tabIndex={-1} autoComplete="off" value={fax} onChange={(e) => setFax(e.target.value)} />
              </div>
              <button className="btn btn-sig" disabled={state === "sending"}>
                {state === "sending" ? "Starting…" : "Build my mockup →"}
              </button>
              {state === "error" && (
                <p className="err" role="alert" style={{ flexBasis: "100%", margin: 0 }}>
                  {error}
                </p>
              )}
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
