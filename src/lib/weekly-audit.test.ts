// src/lib/weekly-audit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { weekStart, voiceCallStats, voiceCallsHealthy, scoreDrops, embedPresent, numberLinked, auditStatus, shouldSendSummary, alertCards, isNewConversation, callsCheck, siteCheck, liveSiteCheck, domainPointsCheck, formCheck, formPresent } from "./weekly-audit.ts";

test("week start is the Monday (UTC) of the current week", () => {
  assert.equal(weekStart(Date.parse("2026-11-30T14:00:00Z")), "2026-11-30"); // Monday
  assert.equal(weekStart(Date.parse("2026-12-06T23:59:00Z")), "2026-11-30"); // Sunday
  assert.equal(weekStart(Date.parse("2026-12-07T00:00:00Z")), "2026-12-07");
});

const call = (mins: number, endedReason = "customer-ended-call", startedAt = "2026-11-25T15:00:00Z") => ({
  startedAt,
  endedAt: new Date(Date.parse(startedAt) + mins * 60_000).toISOString(),
  endedReason,
});

test("call stats: answered, handed off, average minutes, errors", () => {
  const s = voiceCallStats([call(2), call(4, "assistant-forwarded-call"), call(0, "pipeline-error-openai-llm-failed"), call(3, "call.in-progress.error-vapifault")]);
  assert.equal(s.total, 4);
  assert.equal(s.errored, 2);
  assert.equal(s.answered, 2);
  assert.equal(s.handedOff, 1);
  assert.equal(s.avgMinutes, 3);
  assert.equal(s.afterHours, undefined);
});

test("call stats: empty week and after-hours counting", () => {
  assert.deepEqual(voiceCallStats([]), { total: 0, answered: 0, handedOff: 0, avgMinutes: 0, errored: 0 });
  const s = voiceCallStats([call(1, undefined, "2026-11-25T03:00:00Z"), call(1)], (ms) => new Date(ms).getUTCHours() < 6);
  assert.equal(s.afterHours, 1);
});

test("voice unhealthy only at 3+ errors making up 30%+", () => {
  assert.equal(voiceCallsHealthy({ total: 11, errored: 3 }), true);
  assert.equal(voiceCallsHealthy({ total: 10, errored: 3 }), false);
  assert.equal(voiceCallsHealthy({ total: 9, errored: 3 }), false);
  assert.equal(voiceCallsHealthy({ total: 2, errored: 2 }), true);
  assert.equal(voiceCallsHealthy({ total: 0, errored: 0 }), true);
});

test("score drops of 15+ points; no previous scores means no drops", () => {
  assert.deepEqual(scoreDrops({ seo: 80, trust: 70, speed: 90 }, { seo: 65, trust: 56, speed: 95 }), ["seo"]);
  assert.deepEqual(scoreDrops(undefined, { seo: 10 }), []);
});

test("embed detection matches this client's exact slug only", () => {
  const tag = (s: string) => `<script src="https://jontri.com/api/chatbot?client=${s}&color=%2335e0c2"></script>`;
  assert.equal(embedPresent(tag("acme"), "acme"), true);
  assert.equal(embedPresent(`<script src="/api/chatbot?client=acme"></script>`, "acme"), true);
  assert.equal(embedPresent(tag("acme-hvac"), "acme"), false);
  assert.equal(embedPresent(tag("bolt"), "acme"), false);
  assert.equal(embedPresent("<html></html>", "acme"), false);
});

test("phone number linked directly or through the scheduled server URL", () => {
  assert.equal(numberLinked({ assistantId: "a1" }, "a1"), true);
  assert.equal(numberLinked({ assistantId: null, server: { url: "https://jontri.com/api/vapi/inbound?assistant=a1&s=x" } }, "a1"), true);
  assert.equal(numberLinked({ assistantId: "other" }, "a1"), false);
  assert.equal(numberLinked({}, "a1"), false);
});

test("status: any failed check needs attention; skipped checks don't", () => {
  assert.equal(auditStatus([{ service: "chatbot", name: "x", ok: true, detail: "" }, { service: "seo-audit", name: "y", ok: null, detail: "not set up" }]), "healthy");
  assert.equal(auditStatus([{ service: "chatbot", name: "x", ok: false, detail: "gone" }]), "attention");
  assert.equal(auditStatus([]), "healthy");
});

test("summary sends once per week, only when healthy", () => {
  assert.equal(shouldSendSummary({ status: "healthy", sent_at: null }), true);
  assert.equal(shouldSendSummary({ status: "healthy", sent_at: "2026-11-30T14:05:00Z" }), false);
  assert.equal(shouldSendSummary({ status: "attention", sent_at: null }), false);
  assert.equal(shouldSendSummary(null), false);
});

test("alert cards: unresolved attention rows with failed checks only", () => {
  const cards = alertCards(
    [
      { slug: "a", week_start: "2026-11-30", status: "attention", resolved_at: null, checks: [{ service: "chatbot", name: "Chatbot code on website", ok: false, detail: "Not found on acme.com" }, { service: "seo-audit", name: "SEO", ok: true, detail: "" }] },
      { slug: "b", week_start: "2026-11-30", status: "attention", resolved_at: "2026-11-30T15:00:00Z", checks: [] },
      { slug: "c", week_start: "2026-11-30", status: "healthy", resolved_at: null, checks: [] },
    ],
    { a: "Acme" },
  );
  assert.deepEqual(cards, [{ slug: "a", business: "Acme", weekStart: "2026-11-30", problems: ["Chatbot code on website: Not found on acme.com"] }]);
});

test("a new conversation is one with no assistant reply yet (the widget sends the first message in history)", () => {
  assert.equal(isNewConversation([]), true);
  assert.equal(isNewConversation(undefined), true);
  assert.equal(isNewConversation([{ role: "user", content: "hi" }]), true);
  assert.equal(isNewConversation([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }, { role: "user", content: "x" }]), false);
});

test("a failed Vapi call listing is a failed check, not a quiet week", () => {
  assert.deepEqual(callsCheck(false, 429, null), { service: "voice-agent", name: "Calls completing", ok: false, detail: "Couldn't read this week's calls from Vapi (429)" });
  assert.equal(callsCheck(true, 200, { total: 5, errored: 0, answered: 5 }).ok, true);
  assert.equal(callsCheck(true, 200, { total: 4, errored: 3, answered: 1 }).ok, false);
});

test("an error page isn't a reachable website", () => {
  assert.equal(siteCheck("acme.com", 522, []).ok, false);
  assert.match(siteCheck("acme.com", 503, []).detail, /503/);
  assert.equal(siteCheck("acme.com", 200, []).ok, true);
  assert.equal(siteCheck("acme.com", 200, ["seo"]).ok, false);
});

test("speed doesn't count toward score-drop alarms (one slow fetch isn't a problem)", () => {
  assert.deepEqual(scoreDrops({ speed: 100, seo: 80 }, { speed: 75, seo: 80 }), []);
});

test("alerts: only each client's newest week; an older unresolved week is superseded", () => {
  const bad = [{ service: "chatbot", name: "C", ok: false, detail: "x" }];
  const cards = alertCards(
    [
      { slug: "a", week_start: "2026-11-23", status: "attention", resolved_at: null, checks: bad },
      { slug: "a", week_start: "2026-11-30", status: "healthy", resolved_at: null, checks: [] },
      { slug: "b", week_start: "2026-11-23", status: "attention", resolved_at: null, checks: bad },
      { slug: "b", week_start: "2026-11-30", status: "attention", resolved_at: null, checks: bad },
    ],
    {},
  );
  assert.deepEqual(cards.map((c) => [c.slug, c.weekStart]), [["b", "2026-11-30"]]);
});

test("liveSiteCheck: our site over HTTPS passes; parked or moved fails", () => {
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: true }).ok, true);
  assert.match(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: null, https: true }).detail, /isn't showing your Jontri website/);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: false, status: 0, siteHeader: null, https: true }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 500, siteHeader: "acme", https: true }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: false }).ok, false);
  assert.equal(liveSiteCheck("acme.com", "acme", { ok: true, status: 200, siteHeader: "acme", https: true }).service, "website");
});

test("domainPointsCheck and formCheck", () => {
  assert.equal(domainPointsCheck("acme.com", { status: "verified", reason: "" }).ok, true);
  assert.match(domainPointsCheck("acme.com", { status: "pending", reason: "Your DNS doesn't point to us yet." }).detail, /A @ → 76\.76\.21\.21/);
  assert.equal(domainPointsCheck("acme.com", null).ok, null);
  assert.equal(formCheck("acme", true, { status: 405, siteHeader: "acme" }).ok, true);
  assert.equal(formCheck("acme", false, { status: 405, siteHeader: "acme" }).ok, false);
  assert.equal(formCheck("acme", true, null).ok, false);
  assert.equal(formPresent('<form action="/_jontri/contact" method="post">'), true);
  assert.equal(formPresent('<form action="#">'), false);
});
