import { test } from "node:test";
import assert from "node:assert/strict";
import { activeClients, needsAttention, recentActivity, callsFromAudits, conversationsThisWeek, type HomeClient } from "./dashboard-home.ts";

const c = (o: Partial<HomeClient>): HomeClient => ({ slug: "a", name: "Acme", stage: "live", billing_status: "paid", created_at: "2026-11-01T00:00:00Z", services: {}, ...o });

test("activeClients counts building, review and live", () => {
  const r = activeClients([c({ stage: "live" }), c({ stage: "building" }), c({ stage: "review" }), c({ stage: "paused" }), c({ stage: "signed_up" })]);
  assert.deepEqual(r, { active: 3, total: 5 });
});

test("needsAttention orders failed, alerts, past due, needs setup; skips paused; max 8", () => {
  const items = needsAttention(
    [
      c({ slug: "n", name: "Needs", services: { chatbot: { status: "needs_setup", detail: "Add website" } } }),
      c({ slug: "p", name: "Pays", billing_status: "past_due" }),
      c({ slug: "f", name: "Fails", services: { website: { status: "error", review: "draft", detail: "Build timed out" } } }),
      c({ slug: "z", name: "Paused", stage: "paused", services: { chatbot: { status: "needs_setup" } } }),
    ],
    [{ slug: "al", business: "Alerted", problems: ["Chatbot: not on site"] }],
  );
  assert.deepEqual(items.map((i) => i.kind), ["failed", "alert", "past_due", "needs_setup"]);
  assert.equal(items[0].href, "/dashboard/review");
  assert.equal(items[2].href, "/dashboard/clients?client=p");
  assert.equal(items.some((i) => i.slug === "z"), false);
  const many = needsAttention(Array.from({ length: 12 }, (_, i) => c({ slug: `s${i}`, billing_status: "past_due" })), []);
  assert.equal(many.length, 8);
});

test("recentActivity merges sign-ups, builds, approvals and site approvals, newest first, max 10", () => {
  const acts = recentActivity(
    [c({ slug: "a", name: "Acme", created_at: "2026-11-01T00:00:00Z", services: { chatbot: { built_at: "2026-11-03T00:00:00Z", reviewed_at: "2026-11-04T00:00:00Z" } } })],
    [{ slug: "a", at: "2026-11-05T00:00:00Z" }],
  );
  assert.deepEqual(acts.map((a) => a.text), ["Approved their website", "You approved AI Chatbot", "AI Chatbot built", "Signed up"]);
  assert.equal(acts[0].business, "Acme");
  const lots = recentActivity(Array.from({ length: 15 }, (_, i) => c({ slug: `s${i}`, created_at: `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00Z` })), []);
  assert.equal(lots.length, 10);
});

test("callsFromAudits uses each client's newest week only and counts calls that errored too", () => {
  const calls = callsFromAudits([
    { slug: "a", week_start: "2026-11-23", checks: [{ service: "voice-agent", name: "Calls completing", ok: true, detail: "12 calls this week" }] },
    { slug: "a", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls completing", ok: true, detail: "7 calls this week" }] },
    { slug: "b", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls completing", ok: false, detail: "2 of 5 calls ended in errors" }] },
    { slug: "c", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls completing", ok: false, detail: "Couldn't read this week's calls from Vapi (500)" }] },
  ]);
  assert.deepEqual(calls, { a: 7, b: 5, c: 0 });
  assert.deepEqual(
    conversationsThisWeek(4, [{ slug: "a", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls completing", ok: true, detail: "7 calls this week" }] }]),
    { chats: 4, calls: 7, forms: 0 },
  );
});

test("needsAttention lists domains waiting on DNS after the other kinds", () => {
  const items = needsAttention([c({ slug: "p", billing_status: "past_due" })], [], [{ slug: "d", business: "Dee", domain: "dee.com" }]);
  assert.deepEqual(items.map((i) => i.kind), ["past_due", "dns"]);
  assert.equal(items[1].text, "dee.com is waiting for DNS");
  assert.equal(items[1].href, "/dashboard/clients?client=d");
});

test("conversationsThisWeek includes website form messages", () => {
  assert.deepEqual(conversationsThisWeek(2, [], 3), { chats: 2, calls: 0, forms: 3 });
  assert.deepEqual(conversationsThisWeek(2, []), { chats: 2, calls: 0, forms: 0 });
});
