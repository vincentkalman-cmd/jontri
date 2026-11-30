"use client";

import { useState, type FormEvent } from "react";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, primaryBtn, inputCls, panelCls } from "@/components/site/ui";

export default function ResetPasswordPage() {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    const token = new URLSearchParams(window.location.search).get("t") || "";
    setLoading(true);
    try {
      const res = await fetch("/api/client-auth/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password: pw }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.next === "string") window.location.assign(data.next);
      else setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <SiteNav />
      <main className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-bg-primary flex items-center justify-center px-4 py-16">
        <PageGlow />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <Kicker>Client portal</Kicker>
            <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-[-0.04em] leading-none text-text-primary">Choose a password</h1>
            <p className="text-text-secondary mt-4">You&apos;ll use it with your email to sign in on jontri.com.</p>
          </div>
          <form onSubmit={submit} className={`${panelCls} p-7 space-y-5`}>
            <div>
              <label htmlFor="pw" className="block text-sm font-medium text-text-secondary mb-2">New password</label>
              <input id="pw" type="password" autoComplete="new-password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} className={inputCls} placeholder="At least 8 characters" />
            </div>
            <div>
              <label htmlFor="pw2" className="block text-sm font-medium text-text-secondary mb-2">Type it again</label>
              <input id="pw2" type="password" autoComplete="new-password" required minLength={8} value={pw2} onChange={(e) => setPw2(e.target.value)} className={inputCls} />
            </div>
            {error && <p className="text-sm text-[#FF9B8A]" role="alert">{error}</p>}
            <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>{loading ? "Saving…" : "Save and sign in →"}</button>
          </form>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
