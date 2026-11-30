import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLeadInput, mergeLead, leadsToRemind, isLeadStatus, type LeadRow } from "./lead-model.ts";

const NOW = "2026-11-28T12:00:00.000Z";

test("normalizes email casing and spaces, trims fields, drops empties", () => {
  const r = normalizeLeadInput({ email: "  Pat@Northwind-Aviation.COM ", source: "contact", summary: "Asked about voice", name: "  ", phone: " 720 555 0101 ", data: { message: "hi" } });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.lead.email, "pat@northwind-aviation.com");
  assert.equal(r.lead.name, undefined);
  assert.equal(r.lead.phone, "720 555 0101");
  assert.deepEqual(r.lead.data, { message: "hi" });
});

test("rejects bad email or unknown source without throwing", () => {
  assert.equal(normalizeLeadInput({ email: "nope", source: "contact", summary: "" }).ok, false);
  assert.equal(normalizeLeadInput({ email: "a@b.co", source: "hack", summary: "" }).ok, false);
  assert.equal(normalizeLeadInput(null).ok, false);
});

test("caps long fields and oversized data", () => {
  const r = normalizeLeadInput({ email: "a@b.co", source: "contact", summary: "x".repeat(900), company: "c".repeat(900), data: { blob: "y".repeat(9000) } });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.lead.summary.length, 300);
  assert.equal(r.lead.company?.length, 200);
  assert.deepEqual(r.lead.data, {});
});

test("a new lead starts as new with one event", () => {
  const r = normalizeLeadInput({ email: "a@b.co", source: "site-score", summary: "Scored b.co", website: "b.co" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const row = mergeLead(null, r.lead, NOW);
  assert.equal(row.status, "new");
  assert.equal(row.created_at, NOW);
  assert.equal(row.website, "b.co");
  assert.equal(row.events.length, 1);
  assert.equal(row.events[0].source, "site-score");
});

function existing(status: LeadRow["status"]): LeadRow {
  return { email: "a@b.co", name: "Pat", phone: null, company: "B", website: "b.co", status, events: [{ at: "2026-11-01T00:00:00.000Z", source: "contact", summary: "old", data: {} }], created_at: "2026-11-01T00:00:00.000Z", last_activity_at: "2026-11-01T00:00:00.000Z" };
}

test("returning lead keeps booked/signed_up/contacted, closed becomes new, signup always signs up", () => {
  const input = (source: string) => {
    const r = normalizeLeadInput({ email: "A@b.co", source, summary: "again" });
    assert.ok(r.ok);
    return (r as { ok: true; lead: Parameters<typeof mergeLead>[1] }).lead;
  };
  assert.equal(mergeLead(existing("booked"), input("checklist"), NOW).status, "booked");
  assert.equal(mergeLead(existing("signed_up"), input("mockup"), NOW).status, "signed_up");
  assert.equal(mergeLead(existing("contacted"), input("site-score"), NOW).status, "contacted");
  assert.equal(mergeLead(existing("closed"), input("contact"), NOW).status, "new");
  assert.equal(mergeLead(existing("booked"), input("signup"), NOW).status, "signed_up");
});

test("merge keeps old values unless new ones are given, prepends events, keeps created_at", () => {
  const r = normalizeLeadInput({ email: "a@b.co", source: "contact", summary: "new msg", phone: "720-555-0101" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const row = mergeLead(existing("new"), r.lead, NOW);
  assert.equal(row.name, "Pat");
  assert.equal(row.phone, "720-555-0101");
  assert.equal(row.events[0].summary, "new msg");
  assert.equal(row.events.length, 2);
  assert.equal(row.created_at, "2026-11-01T00:00:00.000Z");
  assert.equal(row.last_activity_at, NOW);
});

test("event history is capped at 30", () => {
  const old = existing("new");
  old.events = Array.from({ length: 30 }, (_, i) => ({ at: NOW, source: "contact" as const, summary: `e${i}`, data: {} }));
  const r = normalizeLeadInput({ email: "a@b.co", source: "contact", summary: "latest" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const row = mergeLead(old, r.lead, NOW);
  assert.equal(row.events.length, 30);
  assert.equal(row.events[0].summary, "latest");
});

test("reminds only new leads at least 48h old, oldest first, max 50", () => {
  const now = Date.parse(NOW);
  const h = (n: number) => new Date(now - n * 3600_000).toISOString();
  const leads = [
    { id: "young", status: "new", created_at: h(47) },
    { id: "old", status: "new", created_at: h(100) },
    { id: "older", status: "new", created_at: h(200) },
    { id: "done", status: "contacted", created_at: h(300) },
  ];
  assert.deepEqual(leadsToRemind(leads, now).map((l) => l.id), ["older", "old"]);
  const many = Array.from({ length: 60 }, (_, i) => ({ status: "new", created_at: h(49 + i) }));
  assert.equal(leadsToRemind(many, now).length, 50);
});

test("status guard", () => {
  assert.equal(isLeadStatus("booked"), true);
  assert.equal(isLeadStatus("deleted"), false);
});
