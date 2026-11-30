"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LuMail, LuArrowLeft } from "react-icons/lu";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, primaryBtn, inputCls, panelCls } from "@/components/site/ui";

type Mode = "client" | "link" | "sent" | "owner";

const linkBtn = "inline-flex min-h-11 items-center rounded text-sm text-text-secondary focus-visible:outline-2 focus-visible:outline-accent hover:text-accent active:text-accent-dark transition-colors cursor-pointer";

export default function SignInPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("client");
  const [linkPurpose, setLinkPurpose] = useState<"set" | "reset">("reset");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // The dashboard redirects here with ?owner so the owner lands on the password form.
  // A client who's already signed in goes straight to their portal.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("owner")) {
      setMode("owner");
      return;
    }
    fetch("/api/client-auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.next) router.replace(d.next);
      })
      .catch(() => {});
  }, [router]);

  function switchMode(next: Mode) {
    setError("");
    setMode(next);
  }

  async function handleClientSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/client-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.next === "string") {
        router.push(data.next);
        return;
      }
      setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLinkSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/client-auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, purpose: linkPurpose }),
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

  const passwordField = (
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
          aria-label={showPassword ? "Hide password" : "Show password"}
          className="absolute right-3 top-1/2 -translate-y-1/2 rounded font-mono text-xs text-text-muted hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent"
        >
          {showPassword ? "HIDE" : "SHOW"}
        </button>
      </div>
    </div>
  );

  const errorLine = error && (
    <p className="text-sm text-[#FF9B8A]" role="alert">
      {error}
    </p>
  );

  const backToSignIn = (label: string) => (
    <button type="button" onClick={() => switchMode("client")} className={`mx-auto flex items-center gap-2 ${linkBtn}`}>
      <LuArrowLeft size={14} aria-hidden /> {label}
    </button>
  );

  const subtitle =
    mode === "owner"
      ? "Sign in to the Jontri dashboard."
      : mode === "link"
        ? linkPurpose === "set"
          ? "Enter the email you signed up with and we'll send a link to set your password."
          : "Enter your email and we'll send a link to reset your password."
        : mode === "sent"
          ? "Check your inbox."
          : "Sign in to see your services, progress and billing.";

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
            <p className="text-text-secondary mt-4">{subtitle}</p>
          </div>

          {mode === "sent" && (
            <div className={`${panelCls} p-7 text-center`} role="status">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent/12 text-accent">
                <LuMail size={22} aria-hidden />
              </div>
              <h2 className="text-xl font-bold text-text-primary mb-2">Check your email</h2>
              <p className="text-text-secondary text-sm">
                If <span className="text-text-primary">{email}</span> belongs to a Jontri client, a link is on its way. It works once and
                expires in 1 hour; check spam if you don&apos;t see it.
              </p>
              <p className="text-text-muted text-sm mt-4">
                Still nothing?{" "}
                <a href="mailto:vincent@jontri.com?subject=Portal%20access" className="text-accent-light hover:text-accent transition-colors">
                  Email vincent@jontri.com
                </a>
              </p>
              <div className="mt-6">{backToSignIn("Back to sign in")}</div>
            </div>
          )}

          {mode === "client" && (
            <form onSubmit={handleClientSubmit} className={`${panelCls} p-7 space-y-5`}>
              {emailField}
              {passwordField}
              {errorLine}
              <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>
                {loading ? "Signing in…" : "Sign in →"}
              </button>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLinkPurpose("reset");
                    switchMode("link");
                  }}
                  className={linkBtn}
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkPurpose("set");
                    switchMode("link");
                  }}
                  className={linkBtn}
                >
                  First time here? Set your password
                </button>
              </div>
            </form>
          )}

          {mode === "link" && (
            <form onSubmit={handleLinkSubmit} className={`${panelCls} p-7 space-y-5`}>
              {emailField}
              {errorLine}
              <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>
                {loading ? "Sending…" : "Send me the link →"}
              </button>
              {backToSignIn("Back to sign in")}
            </form>
          )}

          {mode === "owner" && (
            <form onSubmit={handleOwnerSubmit} className={`${panelCls} p-7 space-y-5`}>
              {emailField}
              {passwordField}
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
