"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LuMail, LuArrowLeft } from "react-icons/lu";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, primaryBtn, inputCls, panelCls } from "@/components/site/ui";

type Mode = "client" | "sent" | "owner";

const linkBtn = "text-sm text-text-secondary hover:text-accent active:text-accent-dark transition-colors cursor-pointer";

export default function SignInPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // The dashboard redirects here with ?owner so the owner lands on the password form.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("owner")) setMode("owner");
  }, []);

  function switchMode(next: Mode) {
    setError("");
    setMode(next);
  }

  async function handleClientSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/portal-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setMode("sent");
      } else if (res.status === 429) {
        setError("Too many tries. Please wait a few minutes and try again.");
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error || "Something went wrong. Please try again.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOwnerSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        router.push("/dashboard");
      } else {
        setError("Invalid email or password");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const emailField = (
    <div>
      <label htmlFor="email" className="block text-sm font-medium text-text-secondary mb-2">
        Email
      </label>
      <input
        id="email"
        type="email"
        required
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@company.com"
        className={inputCls}
      />
    </div>
  );

  const errorLine = error && (
    <p className="text-sm text-[#FF9B8A]" role="alert">
      {error}
    </p>
  );

  return (
    <>
      <SiteNav />
      <main className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-bg-primary flex items-center justify-center px-4 py-16">
        <PageGlow />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <Kicker>{mode === "owner" ? "Owner" : "Client portal"}</Kicker>
            <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-[-0.04em] leading-none text-text-primary">
              Welcome back.
            </h1>
            <p className="text-text-secondary mt-4">
              {mode === "owner"
                ? "Sign in to the Jontri dashboard."
                : "Enter the email you signed up with and we'll send you a link to your portal."}
            </p>
          </div>

          {mode === "sent" && (
            <div className={`${panelCls} p-7 text-center`} role="status">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent/12 text-accent">
                <LuMail size={22} aria-hidden />
              </div>
              <h2 className="text-xl font-bold text-text-primary mb-2">Check your email</h2>
              <p className="text-text-secondary text-sm">
                If <span className="text-text-primary">{email}</span> belongs to a Jontri client, your portal link is on
                its way. It can take a minute; check spam if you don&apos;t see it.
              </p>
              <p className="text-text-muted text-sm mt-4">
                Still nothing?{" "}
                <a href="mailto:vincent@jontri.com?subject=Portal%20access" className="text-accent-light hover:text-accent transition-colors">
                  Email vincent@jontri.com
                </a>
              </p>
              <button type="button" onClick={() => switchMode("client")} className={`mt-6 mx-auto flex items-center gap-2 ${linkBtn}`}>
                <LuArrowLeft size={14} aria-hidden /> Use a different email
              </button>
            </div>
          )}

          {mode === "client" && (
            <form onSubmit={handleClientSubmit} className={`${panelCls} p-7 space-y-5`}>
              {emailField}
              {errorLine}
              <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>
                {loading ? "Sending…" : "Email me my portal link →"}
              </button>
            </form>
          )}

          {mode === "owner" && (
            <form onSubmit={handleOwnerSubmit} className={`${panelCls} p-7 space-y-5`}>
              {emailField}
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-text-secondary mb-2">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className={`${inputCls} pr-16`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-text-muted hover:text-text-primary transition-colors cursor-pointer"
                  >
                    {showPassword ? "HIDE" : "SHOW"}
                  </button>
                </div>
              </div>
              {errorLine}
              <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>
                {loading ? "Signing in…" : "Sign in →"}
              </button>
              <div className="text-center">
                <button type="button" onClick={() => switchMode("client")} className={linkBtn}>
                  I&apos;m a client
                </button>
              </div>
            </form>
          )}

          <p className="text-center text-text-muted text-sm mt-6">
            Not a client yet?{" "}
            <Link href="/#demo" className="text-accent-light hover:text-accent transition-colors">
              See what we build →
            </Link>
          </p>
          {mode !== "owner" && (
            <p className="text-center mt-1">
              <button type="button" onClick={() => switchMode("owner")} className="px-3 py-3 text-xs text-text-muted hover:text-text-secondary active:text-text-primary transition-colors cursor-pointer">
                Owner sign in
              </button>
            </p>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
