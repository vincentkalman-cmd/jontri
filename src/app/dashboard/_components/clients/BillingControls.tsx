"use client";

import { useState } from "react";
import { billingLabel, type DashboardClient } from "@/lib/dashboard-client";

const btn =
  "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";
const field = "bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";

/** Owner's billing box: current status, and (when no plan is active) set a price and email a Pay now link. */
export default function BillingControls({ client, onUpdated }: { client: DashboardClient; onUpdated: (c?: DashboardClient) => void }) {
  const [price, setPrice] = useState(client.monthly_rate ? String(client.monthly_rate) : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const active = client.has_subscription && (client.billing_status === "paid" || client.billing_status === "past_due");
  const label = billingLabel(client.billing_status) || "No plan yet";
  const tone =
    client.billing_status === "paid" ? "bg-success/15 text-success"
      : client.billing_status === "past_due" ? "bg-red-500/15 text-red-400"
        : "bg-border text-text-muted";

  async function send() {
    const amount = Number(price.trim());
    if (!window.confirm(`Email ${client.contact.email || "the client"} a payment link for $${amount.toLocaleString("en-US")}/month?`)) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.slug)}/payment-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthlyRate: price.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg(res.ok ? "Payment link sent." : data.error || "Couldn't send the link.");
      if (res.ok || res.status === 502) onUpdated();
    } catch {
      setMsg("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-6 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted uppercase tracking-wide">Billing</p>
        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${tone}`}>
          {label}
          {client.monthly_rate ? ` · $${client.monthly_rate.toLocaleString("en-US")}/mo` : ""}
        </span>
      </div>
      {!active && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={`mrate-${client.slug}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">
              Monthly price ($)
            </label>
            <input
              id={`mrate-${client.slug}`}
              inputMode="numeric"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ""))}
              className={`${field} w-32`}
              placeholder="2500"
            />
          </div>
          <button type="button" onClick={send} disabled={busy || !price.trim()} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy ? "Sending…" : "Send payment link"}
          </button>
        </div>
      )}
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </div>
  );
}
