import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLead, safePagePath } from "./site-leads.ts";

test("parseLead recognises fields by name and keeps the rest as extra", () => {
  const r = parseLead({ "Full Name": "Jane Doe", "your-email": "jane@x.com", Tel: "720-555-0100", "How can we help?": "Leaky pipe", service: "Drains", page: "/contact", company_website: "" });
  assert.deepEqual(r, { ok: true, lead: { name: "Jane Doe", email: "jane@x.com", phone: "720-555-0100", message: "Leaky pipe", extra: { service: "Drains" } } });
});

test("parseLead joins first and last names and multiple message fields", () => {
  const r = parseLead({ first_name: "Jane", last_name: "Doe", message: "Hi", details: "Tuesday works", email: "j@x.co" });
  assert.equal(r.ok && r.lead.name, "Jane Doe");
  assert.equal(r.ok && r.lead.message, "Hi\n\nTuesday works");
});

test("parseLead: honeypot is spam; nothing to reply to is an error; bad email kept as extra", () => {
  assert.deepEqual(parseLead({ message: "buy", company_website: "http://spam" }), { ok: false, spam: true, error: "spam" });
  const none = parseLead({ name: "Jane" });
  assert.equal(none.ok, false);
  assert.equal(!none.ok && none.spam, false);
  const bad = parseLead({ email: "not-an-email", message: "Call me" });
  assert.equal(bad.ok && bad.lead.email, "");
  assert.equal(bad.ok && bad.lead.extra.email_given, "not-an-email");
});

test("parseLead caps sizes and extra keys", () => {
  const fields: Record<string, string> = { message: "x".repeat(9000) };
  for (let i = 0; i < 20; i++) fields[`q${i}`] = "y".repeat(900);
  const r = parseLead(fields);
  assert.equal(r.ok && r.lead.message.length, 5000);
  assert.equal(r.ok && Object.keys(r.lead.extra).length, 10);
  assert.equal(r.ok && r.lead.extra.q0.length, 500);
});

test("safePagePath only allows same-site paths", () => {
  assert.equal(safePagePath("/contact"), "/contact");
  assert.equal(safePagePath("/services/drain-cleaning"), "/services/drain-cleaning");
  for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "contact", "", null, "/a?x=1", "/a#b", "/" + "a".repeat(300)]) assert.equal(safePagePath(bad), "/", String(bad));
});

test("review fix: a lead is never silently lost", async () => {
  const { leadRecipient, leadRedirect } = await import("./site-leads.ts");
  assert.equal(leadRecipient("owner@biz.com", "vince@jontri.com"), "owner@biz.com");
  assert.equal(leadRecipient(null, "vince@jontri.com"), "vince@jontri.com");
  assert.equal(leadRecipient("", ""), null);
  assert.equal(leadRedirect({ saved: true, emailed: false }), "1");
  assert.equal(leadRedirect({ saved: false, emailed: true }), "1");
  assert.equal(leadRedirect({ saved: false, emailed: false }), "0");
});
