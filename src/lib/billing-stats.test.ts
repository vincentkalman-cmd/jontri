import { test } from "node:test";
import assert from "node:assert/strict";
import { toInv, toSub, monthlyAmount, billingStats, type Inv, type Sub } from "./billing-stats.ts";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

test("toInv reads paid_at from status_transitions and expanded customers", () => {
  const inv = toInv({
    id: "in_1",
    customer: { id: "cus_1", name: "Acme HVAC", email: "a@x.com" },
    status: "paid",
    amount_paid: 150000,
    amount_due: 150000,
    created: sec("2026-12-01T00:00:00Z"),
    due_date: null,
    status_transitions: { paid_at: sec("2026-12-03T00:00:00Z") },
    hosted_invoice_url: "https://inv",
  });
  assert.deepEqual(inv, {
    id: "in_1", customer: "cus_1", customerName: "Acme HVAC", status: "paid", amountPaid: 150000, amountDue: 150000,
    created: sec("2026-12-01T00:00:00Z"), dueDate: null, paidAt: sec("2026-12-03T00:00:00Z"), url: "https://inv", attemptCount: 0,
  });
  assert.equal(toInv({ id: 5 }), null);
  assert.equal(toInv(null), null);
});

test("toSub reads current_period_end from the subscription or, on new API versions, from its items", () => {
  const item = { price: { unit_amount: 150000, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 };
  const oldShape = toSub({ id: "sub_1", customer: "cus_1", status: "active", current_period_end: 100, items: { data: [item] } });
  const newShape = toSub({ id: "sub_2", customer: { id: "cus_2", email: "b@x.com" }, status: "active", items: { data: [{ ...item, current_period_end: 200 }] } });
  assert.equal(oldShape?.periodEnd, 100);
  assert.equal(newShape?.periodEnd, 200);
  assert.equal(newShape?.customerName, "b@x.com");
  assert.equal(toSub({ id: "sub_3", status: "active" }), null);
});

test("monthlyAmount normalises yearly, weekly and multi-month prices", () => {
  const s = (interval: Sub["items"][number]["interval"], count: number, unit: number, qty = 1): Sub => ({
    id: "s", customer: "c", customerName: "c", status: "active", periodEnd: 0, items: [{ unitAmount: unit, quantity: qty, interval, intervalCount: count }],
  });
  assert.equal(monthlyAmount(s("month", 1, 150000)), 150000);
  assert.equal(monthlyAmount(s("year", 1, 1200000)), 100000);
  assert.equal(monthlyAmount(s("month", 3, 300000)), 100000);
  assert.equal(monthlyAmount(s("week", 1, 1200)), 5200);
  assert.equal(monthlyAmount(s("month", 1, 50000, 2)), 100000);
});

const inv = (o: Partial<Inv>): Inv => ({
  id: "in", customer: "cus_1", customerName: "Acme", status: "paid", amountPaid: 0, amountDue: 0,
  created: sec("2026-12-01T00:00:00Z"), dueDate: null, paidAt: null, url: null, attemptCount: 0, ...o,
});
const sub = (o: Partial<Sub>): Sub => ({
  id: "sub", customer: "cus_1", customerName: "Acme", status: "active", periodEnd: sec("2026-12-20T00:00:00Z"),
  items: [{ unitAmount: 150000, quantity: 1, interval: "month", intervalCount: 1 }], ...o,
});

test("billingStats: MRR counts active, trialing and past_due; not canceled", () => {
  const st = billingStats([], [sub({ id: "a" }), sub({ id: "b", status: "past_due" }), sub({ id: "c", status: "canceled" }), sub({ id: "d", status: "trialing" })], NOW);
  assert.equal(st.mrr, 450000);
});

test("billingStats: collected this month, 12 month buckets, recent payments", () => {
  const invoices = [
    inv({ id: "i1", amountPaid: 150000, paidAt: sec("2026-12-03T00:00:00Z"), created: sec("2026-12-01T00:00:00Z") }),
    inv({ id: "i2", amountPaid: 100000, paidAt: sec("2026-11-10T00:00:00Z"), created: sec("2026-11-08T00:00:00Z") }),
    inv({ id: "i3", amountPaid: 90000, paidAt: sec("2025-11-10T00:00:00Z") }), // 13 months ago: outside the chart
  ];
  const st = billingStats(invoices, [], NOW);
  assert.equal(st.collectedThisMonth, 150000);
  assert.equal(st.months.length, 12);
  assert.equal(st.months[0].key, "2026-01");
  assert.equal(st.months[11].key, "2026-12");
  assert.equal(st.months[11].label, "Dec");
  assert.equal(st.months[11].total, 150000);
  assert.equal(st.months[10].total, 100000);
  assert.deepEqual(st.recent.map((r) => r.invoiceId), ["i1", "i2", "i3"]);
  assert.equal(st.avgDaysToPay, 2); // (2 + 2) / 2; i3 is older than 90 days
});

test("billingStats: past due = open invoices past their due date", () => {
  const invoices = [
    inv({ id: "o1", status: "open", amountDue: 150000, dueDate: sec("2026-12-05T00:00:00Z") }),
    inv({ id: "o2", status: "open", amountDue: 50000, dueDate: sec("2026-12-20T00:00:00Z") }), // not due yet
    inv({ id: "o3", status: "open", amountDue: 20000, customer: "cus_2", dueDate: sec("2026-12-01T00:00:00Z") }),
  ];
  const st = billingStats(invoices, [], NOW);
  assert.deepEqual(st.pastDue, { amount: 170000, clients: 2 });
  assert.equal(st.pastDueList[0].invoiceId, "o3"); // most days late first
  assert.equal(st.pastDueList[0].daysLate, 14);
});

test("billingStats: renewals in the next 30 days, soonest first, period amount", () => {
  const st = billingStats([], [
    sub({ id: "late", periodEnd: sec("2027-02-01T00:00:00Z") }),
    sub({ id: "soon", periodEnd: sec("2026-12-18T00:00:00Z") }),
    sub({ id: "mid", periodEnd: sec("2027-01-05T00:00:00Z") }),
    sub({ id: "gone", status: "canceled", periodEnd: sec("2026-12-16T00:00:00Z") }),
  ], NOW);
  assert.deepEqual(st.renewals.map((r) => r.subId), ["soon", "mid"]);
  assert.equal(st.renewals[0].amount, 150000);
});

test("billingStats: empty inputs give zeros and null average", () => {
  const st = billingStats([], [], NOW);
  assert.equal(st.mrr, 0);
  assert.equal(st.avgDaysToPay, null);
  assert.equal(st.months.every((m) => m.total === 0), true);
});

test("review fix: a failed automatic charge (no due date, attempted) counts as past due, days late from creation", () => {
  const raw = toInv({ id: "in_f", customer: "cus_9", status: "open", amount_paid: 0, amount_due: 150000, created: sec("2026-12-10T12:00:00Z"), due_date: null, attempt_count: 2, collection_method: "charge_automatically" });
  assert.equal(raw?.attemptCount, 2);
  const st = billingStats([raw as Inv, inv({ id: "fresh", status: "open", amountDue: 9900, dueDate: null, attemptCount: 0 })], [], NOW);
  assert.deepEqual(st.pastDue, { amount: 150000, clients: 1 });
  assert.equal(st.pastDueList[0].invoiceId, "in_f");
  assert.equal(st.pastDueList[0].daysLate, 5);
});
