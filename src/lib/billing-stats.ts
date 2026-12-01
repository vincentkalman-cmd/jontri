/** Read-only billing numbers from plain Stripe invoice/subscription objects. Pure. Amounts in cents (USD). */

export type Inv = {
  id: string;
  customer: string | null;
  customerName: string;
  status: string;
  amountPaid: number;
  amountDue: number;
  created: number;
  dueDate: number | null;
  paidAt: number | null;
  url: string | null;
  /** Charge attempts; > 0 on an open invoice with no due date means an automatic charge failed. */
  attemptCount: number;
};
export type Sub = {
  id: string;
  customer: string;
  customerName: string;
  status: string;
  periodEnd: number;
  items: { unitAmount: number; quantity: number; interval: "day" | "week" | "month" | "year"; intervalCount: number }[];
};
export type BillingStats = {
  mrr: number;
  collectedThisMonth: number;
  pastDue: { amount: number; clients: number };
  avgDaysToPay: number | null;
  months: { key: string; label: string; total: number }[];
  pastDueList: { invoiceId: string; customer: string | null; customerName: string; amount: number; daysLate: number; url: string | null }[];
  renewals: { subId: string; customer: string; customerName: string; at: number; amount: number }[];
  recent: { invoiceId: string; customer: string | null; customerName: string; amount: number; paidAt: number }[];
};

type O = Record<string, unknown>;
const obj = (v: unknown): O | null => (v && typeof v === "object" ? (v as O) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function customerOf(v: unknown): { id: string | null; name: string } {
  if (typeof v === "string") return { id: v, name: "" };
  const c = obj(v);
  if (!c) return { id: null, name: "" };
  return { id: str(c.id) || null, name: str(c.name) || str(c.email) };
}

export function toInv(raw: unknown): Inv | null {
  const r = obj(raw);
  if (!r || typeof r.id !== "string") return null;
  const cust = customerOf(r.customer);
  const paidAt = num(obj(r.status_transitions)?.paid_at) ?? num(r.paid_at);
  return {
    id: r.id,
    customer: cust.id,
    customerName: cust.name || str(r.customer_name) || str(r.customer_email),
    status: str(r.status),
    amountPaid: num(r.amount_paid) ?? 0,
    amountDue: num(r.amount_due) ?? 0,
    created: num(r.created) ?? 0,
    dueDate: num(r.due_date),
    paidAt,
    url: str(r.hosted_invoice_url) || null,
    attemptCount: num(r.attempt_count) ?? 0,
  };
}

const INTERVALS = ["day", "week", "month", "year"] as const;

export function toSub(raw: unknown): Sub | null {
  const r = obj(raw);
  const cust = customerOf(r?.customer);
  if (!r || typeof r.id !== "string" || !cust.id) return null;
  const data = (obj(r.items)?.data as unknown[]) || [];
  const items: Sub["items"] = [];
  let itemEnd: number | null = null;
  for (const it of data) {
    const o = obj(it);
    const price = obj(o?.price);
    const rec = obj(price?.recurring);
    const interval = str(rec?.interval) as Sub["items"][number]["interval"];
    if (!o || !price || !INTERVALS.includes(interval)) continue;
    items.push({ unitAmount: num(price.unit_amount) ?? 0, quantity: num(o.quantity) ?? 1, interval, intervalCount: num(rec?.interval_count) ?? 1 });
    // Newer Stripe API versions keep the period on each item.
    itemEnd = itemEnd ?? num(o.current_period_end);
  }
  return { id: r.id, customer: cust.id, customerName: cust.name, status: str(r.status), periodEnd: num(r.current_period_end) ?? itemEnd ?? 0, items };
}

const PER_MONTH: Record<Sub["items"][number]["interval"], number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

export function monthlyAmount(sub: Sub): number {
  return Math.round(sub.items.reduce((n, i) => n + (i.unitAmount * i.quantity * PER_MONTH[i.interval]) / Math.max(1, i.intervalCount), 0));
}
const periodAmount = (sub: Sub) => sub.items.reduce((n, i) => n + i.unitAmount * i.quantity, 0);

const BILLING_SUBS = ["active", "trialing", "past_due"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export function billingStats(invoices: Inv[], subs: Sub[], nowMs: number): BillingStats {
  const nowSec = nowMs / 1000;
  const paid = invoices.filter((i) => i.status === "paid" && i.paidAt);
  const thisMonth = monthKey(nowMs);

  const now = new Date(nowMs);
  const months = Array.from({ length: 12 }, (_, k) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + k, 1));
    return { key: monthKey(d.getTime()), label: MONTHS[d.getUTCMonth()], total: 0 };
  });
  const byKey = new Map(months.map((m) => [m.key, m]));
  for (const i of paid) {
    const m = byKey.get(monthKey((i.paidAt as number) * 1000));
    if (m) m.total += i.amountPaid;
  }

  const recentPaid = paid.filter((i) => nowSec - (i.paidAt as number) <= 90 * 86400 && i.created > 0);
  const avgDaysToPay = recentPaid.length
    ? Math.round((recentPaid.reduce((n, i) => n + ((i.paidAt as number) - i.created) / 86400, 0) / recentPaid.length) * 10) / 10
    : null;

  // Sent invoices are late after their due date. Automatic (subscription) charges have no due date: they are late once a charge attempt failed.
  const lateSince = (i: Inv): number | null =>
    i.status !== "open" ? null : i.dueDate !== null ? (i.dueDate < nowSec ? i.dueDate : null) : i.attemptCount > 0 ? i.created : null;
  const overdue = invoices.filter((i) => lateSince(i) !== null);
  const pastDueList = overdue
    .map((i) => ({
      invoiceId: i.id,
      customer: i.customer,
      customerName: i.customerName,
      amount: i.amountDue,
      daysLate: Math.floor((nowSec - (lateSince(i) as number)) / 86400),
      url: i.url,
    }))
    .sort((a, b) => b.daysLate - a.daysLate);

  const renewals = subs
    .filter((s) => ["active", "trialing"].includes(s.status) && s.periodEnd >= nowSec && s.periodEnd - nowSec <= 30 * 86400)
    .sort((a, b) => a.periodEnd - b.periodEnd)
    .map((s) => ({ subId: s.id, customer: s.customer, customerName: s.customerName, at: s.periodEnd, amount: periodAmount(s) }));

  return {
    mrr: subs.filter((s) => BILLING_SUBS.includes(s.status)).reduce((n, s) => n + monthlyAmount(s), 0),
    collectedThisMonth: paid.filter((i) => monthKey((i.paidAt as number) * 1000) === thisMonth).reduce((n, i) => n + i.amountPaid, 0),
    pastDue: { amount: overdue.reduce((n, i) => n + i.amountDue, 0), clients: new Set(overdue.map((i) => i.customer || i.id)).size },
    avgDaysToPay,
    months,
    pastDueList,
    renewals,
    recent: [...paid]
      .sort((a, b) => (b.paidAt as number) - (a.paidAt as number))
      .slice(0, 10)
      .map((i) => ({ invoiceId: i.id, customer: i.customer, customerName: i.customerName, amount: i.amountPaid, paidAt: i.paidAt as number })),
  };
}
