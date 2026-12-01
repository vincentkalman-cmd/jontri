import { test } from "node:test";
import assert from "node:assert/strict";
import { workerRows, workforceSummary, nextAuditAt, WORKER_KINDS } from "./workforce.ts";
import type { HomeClient, AuditRow } from "./dashboard-home.ts";

const c = (o: Partial<HomeClient>): HomeClient => ({ slug: "a", name: "Acme", stage: "live", billing_status: "paid", created_at: "", services: {}, ...o });

test("status per service: approved active is healthy unless its latest check failed", () => {
  const audits: AuditRow[] = [
    { slug: "a", week_start: "2026-11-23", checks: [{ service: "chatbot", name: "Chatbot on site", ok: false, detail: "missing" }] },
    {
      slug: "a",
      week_start: "2026-11-30",
      checks: [
        { service: "chatbot", name: "Chatbot on site", ok: true, detail: "found" },
        { service: "voice-agent", name: "Calls completing", ok: false, detail: "2 of 5 calls ended in errors" },
      ],
    },
  ];
  const rows = workerRows([c({ services: { chatbot: { status: "active" }, "voice-agent": { status: "active", review: "approved" }, prospector: { status: "active" } } })], audits);
  assert.deepEqual(rows.map((r) => [r.service, r.status]), [["chatbot", "healthy"], ["voice-agent", "flagged"]]);
  assert.equal(rows[1].lastCheck?.detail, "2 of 5 calls ended in errors");
  assert.equal(rows[0].lastCheck?.weekStart, "2026-11-30");
});

test("drafts and pending are building; needs_setup waits; error is flagged; paused client is paused", () => {
  const rows = workerRows(
    [
      c({ slug: "b", services: { chatbot: { status: "active", review: "draft" }, website: { status: "pending" }, "seo-audit": { status: "needs_setup" }, "ai-seo": { status: "error", review: "draft" } } }),
      c({ slug: "p", stage: "paused", services: { chatbot: { status: "active" } } }),
    ],
    [],
  );
  assert.deepEqual(rows.map((r) => r.status), ["building", "building", "needs_setup", "flagged", "paused"]);
  assert.equal(rows[0].lastCheck, null);
});

test("summary: health ignores paused and building; node tones", () => {
  const rows = workerRows(
    [
      c({ slug: "a", services: { chatbot: { status: "active" }, website: { status: "needs_setup" } } }),
      c({ slug: "b", services: { chatbot: { status: "error" } } }),
      c({ slug: "p", stage: "paused", services: { chatbot: { status: "active" } } }),
    ],
    [],
  );
  const s = workforceSummary(rows);
  assert.equal(s.running, 2);
  assert.equal(s.healthy, 1);
  assert.equal(s.health, 50);
  const node = (k: string) => s.nodes.find((n) => n.key === k);
  assert.equal(node("chatbot")?.tone, "flagged");
  assert.equal(node("website")?.tone, "waiting");
  assert.equal(node("ai-seo")?.tone, "idle");
  assert.equal(s.nodes.length, WORKER_KINDS.length);
});

test("summary with nothing running has null health", () => {
  assert.equal(workforceSummary([]).health, null);
});

test("nextAuditAt is the next Monday 14:00 UTC", () => {
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-01T10:00:00Z"))).toISOString(), "2026-12-07T14:00:00.000Z"); // Tue
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-07T13:59:00Z"))).toISOString(), "2026-12-07T14:00:00.000Z"); // Mon before
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-07T14:00:00Z"))).toISOString(), "2026-12-14T14:00:00.000Z"); // Mon at
});
