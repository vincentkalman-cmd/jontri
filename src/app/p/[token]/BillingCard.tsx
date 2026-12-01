"use client";

import { useEffect, useRef, useState } from "react";
import { LuCreditCard, LuCheck } from "react-icons/lu";
import { appCard, appPrimaryBtn, appGhostBtn } from "@/components/app/ui";
import type { BillingStatus } from "@/lib/billing";


export interface BillingCardProps {
  token: string;
  status: BillingStatus | null;
  hasCustomer: boolean;
  monthlyRate: number | null;
  justPaid: boolean;
  autoPay: boolean;
}

/** Ask our API for a Stripe URL and go there. Returns an error message, or "" once the browser is leaving. */
async function openStripe(token: string, kind: "checkout" | "billing-portal"): Promise<string> {
  try {
    const res = await fetch(`/api/portal/${encodeURIComponent(token)}/${kind}`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.url === "string") {
      window.location.assign(data.url);
      return "";
    }
    return typeof data.error === "string" ? data.error : "Something went wrong. Please try again.";
  } catch {
    return "Couldn't reach us. Check your connection and try again.";
  }
}

export function BillingCard(p: BillingCardProps) {
  const willAutoPay = p.autoPay && p.status === "unpaid" && !p.justPaid;
  const [busy, setBusy] = useState(willAutoPay);
  const [error, setError] = useState("");
  const started = useRef(false);

  // Payment-link emails land on ?pay=1: go straight to checkout.
  useEffect(() => {
    if (!willAutoPay || started.current) return;
    started.current = true;
    openStripe(p.token, "checkout").then((err) => {
      if (err) {
        setError(err);
        setBusy(false);
      }
    });
  }, [willAutoPay, p.token]);

  if (!p.status) return null;

  async function go(kind: "checkout" | "billing-portal") {
    setBusy(true);
    setError("");
    const err = await openStripe(p.token, kind);
    if (err) {
      setError(err);
      setBusy(false);
    }
  }

  const price = p.monthlyRate ? `$${p.monthlyRate.toLocaleString("en-US")}/month` : "";
  // Back from Stripe before the webhook landed: never offer a second payment.
  const processing = p.justPaid && p.status === "unpaid";

  let title = "";
  let text = "";
  let action: { label: string; kind: "checkout" | "billing-portal"; primary: boolean } | null = null;
  if (processing) {
    title = "Thanks! Your payment is processing";
    text = "This usually takes under a minute. Refresh the page to see it confirmed.";
  } else if (p.status === "unpaid") {
    title = "Finish setting up your payment";
    text = `${price ? `${price}. ` : ""}Secure checkout by Stripe. Cancel any time.`;
    action = { label: "Finish payment", kind: "checkout", primary: true };
  } else if (p.status === "paid") {
    title = "Billing active";
    text = price ? `${price}. Update your card, download invoices or cancel any time.` : "Update your card, download invoices or cancel any time.";
    if (p.hasCustomer) action = { label: "Manage billing", kind: "billing-portal", primary: false };
  } else if (p.status === "past_due") {
    title = "Your last payment didn't go through";
    text = "Update your card to keep your services running.";
    if (p.hasCustomer) action = { label: "Update payment", kind: "billing-portal", primary: true };
  } else {
    title = "Your plan is canceled";
    text = "Reply to any Jontri email to restart.";
  }

  return (
    <section aria-labelledby="billing-h" className={`${appCard} p-5 sm:p-6`}>
      {p.justPaid && p.status === "paid" && (
        <p role="status" className="mb-4 inline-flex items-center gap-2 rounded-full bg-accent/15 px-3 py-1 text-sm font-semibold text-accent">
          <LuCheck size={16} aria-hidden /> Payment received
        </p>
      )}
      {p.status === "unpaid" && !processing && p.monthlyRate && (
        <div className="mb-5 border-b border-white/[.06] pb-5">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Due today</p>
          <p className="mt-2 font-display text-4xl font-extrabold tracking-[-0.03em] text-text-primary">${p.monthlyRate.toLocaleString("en-US")}</p>
          <p className="mt-1 text-sm text-text-secondary">Your Jontri plan, first month</p>
        </div>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent" aria-hidden>
            {p.status === "paid" ? <LuCheck size={20} /> : <LuCreditCard size={20} />}
          </span>
          <div>
            <h2 id="billing-h" className="text-lg font-bold leading-snug text-text-primary">{title}</h2>
            <p className="text-sm text-text-secondary mt-0.5" role={processing ? "status" : undefined}>{text}</p>
          </div>
        </div>
        {action && (
          <button type="button" onClick={() => go(action.kind)} disabled={busy} className={`${action.primary ? appPrimaryBtn : appGhostBtn} sm:flex-shrink-0`}>
            {busy ? "Opening Stripe…" : action.label}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-[var(--app-red)]">{error}</p>}
    </section>
  );
}
