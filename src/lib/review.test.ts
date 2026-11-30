import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REVIEW_SERVICES, reviewState, isVisibleToClient, shouldAutoStart, stuckAutoStarts, draftCards, stageAfterApproval,
  appendInstruction, missingWebsiteServices, stampDrafts, parseRevisedFixes, parseRevisedStrings, serviceLabel,
  markRebuildFailed,
} from "./review.ts";

test("review services", () => {
  assert.deepEqual([...REVIEW_SERVICES], ["chatbot", "voice-agent", "seo-audit", "ai-seo", "website"]);
});

test("missing review field means approved (existing clients unchanged)", () => {
  assert.equal(reviewState({ status: "active" }), "approved");
  assert.equal(reviewState(undefined), "approved");
  assert.equal(reviewState({ status: "active", review: "draft" }), "draft");
  assert.equal(reviewState({ status: "active", review: "changes" }), "changes");
  assert.equal(reviewState({ status: "active", review: "weird" }), "draft");
});

test("only approved services are visible to the client", () => {
  assert.equal(isVisibleToClient({ status: "active" }), true);
  assert.equal(isVisibleToClient({ status: "active", review: "approved" }), true);
  assert.equal(isVisibleToClient({ status: "active", review: "draft" }), false);
  assert.equal(isVisibleToClient({ status: "active", review: "changes" }), false);
});

const pending = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, { status: "pending" }]));

test("auto-start: all review services pending and an early stage", () => {
  assert.equal(shouldAutoStart(pending(["chatbot", "voice-agent", "prospector"]), "kickoff"), true);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "signed_up"), true);
  assert.equal(shouldAutoStart(pending(["seo-audit"]), "proposal"), true);
});

test("auto-start: never after a build, in a later stage, or with no review services", () => {
  assert.equal(shouldAutoStart({ chatbot: { status: "active", review: "draft" }, "voice-agent": { status: "pending" } }, "kickoff"), false);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "building"), false);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "live"), false);
  assert.equal(shouldAutoStart(pending(["prospector", "reporting"]), "kickoff"), false);
  assert.equal(shouldAutoStart({}, "kickoff"), false);
});

test("stuck auto-starts: paid over 15 minutes ago and still all pending", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const base = { stage: "kickoff", billing_status: "paid", services: pending(["chatbot"]) };
  assert.deepEqual(
    stuckAutoStarts(
      [
        { ...base, slug: "old", paid_at: "2026-12-01T11:00:00Z" },
        { ...base, slug: "fresh", paid_at: "2026-12-01T11:50:00Z" },
        { ...base, slug: "unpaid", billing_status: "unpaid", paid_at: null },
        { ...base, slug: "built", paid_at: "2026-12-01T10:00:00Z", services: { chatbot: { status: "active", review: "draft" } } },
      ],
      now,
    ),
    ["old"],
  );
});

test("draft cards: drafts, waiting, failed and rebuilding; oldest first; approved and legacy left out", () => {
  const cards = draftCards([
    {
      slug: "a", name: "Acme",
      services: {
        chatbot: { status: "active", review: "draft", built_at: "2026-12-01T10:00:00Z", detail: "ok" },
        "seo-audit": { status: "needs_setup", review: "draft", built_at: "2026-12-01T09:00:00Z", detail: "Add the client's website URL" },
        "ai-seo": { status: "error", review: "draft", built_at: "2026-12-01T11:00:00Z", detail: "boom" },
        "voice-agent": { status: "active", review: "approved", built_at: "2026-12-01T08:00:00Z" },
        prospector: { status: "manual" },
      },
    },
    { slug: "b", name: "Bolt", services: { chatbot: { status: "active" }, "voice-agent": { status: "active", review: "changes", built_at: "2026-12-01T07:00:00Z" } } },
  ]);
  assert.deepEqual(
    cards.map((c) => [c.slug, c.service, c.kind]),
    [["b", "voice-agent", "rebuilding"], ["a", "seo-audit", "waiting"], ["a", "chatbot", "review"], ["a", "ai-seo", "failed"]],
  );
  assert.equal(cards[2].business, "Acme");
  assert.equal(cards[2].label, "AI Chatbot");
});

test("stage moves to review only when every review service is approved during building", () => {
  const all = { chatbot: { status: "active", review: "approved" }, "seo-audit": { status: "active", review: "approved" }, prospector: { status: "manual" } };
  assert.equal(stageAfterApproval(all, "building"), "review");
  assert.equal(stageAfterApproval({ ...all, "seo-audit": { status: "active", review: "draft" } }, "building"), "building");
  assert.equal(stageAfterApproval(all, "live"), "live");
  assert.equal(stageAfterApproval({ prospector: { status: "manual" } }, "building"), "building");
});

test("instructions: append, trim, cap by dropping oldest notes, reject empty or too long", () => {
  assert.deepEqual(appendInstruction(undefined, "  Never quote prices. "), { ok: true, value: "Never quote prices." });
  assert.deepEqual(appendInstruction("A", "B"), { ok: true, value: "A\n\nB" });
  assert.equal(appendInstruction("x", "   ").ok, false);
  assert.equal(appendInstruction("x", 42).ok, false);
  assert.equal(appendInstruction("x", "y".repeat(1001)).ok, false);
  const big = Array.from({ length: 6 }, (_, i) => `${i}`.repeat(900)).join("\n\n");
  const r = appendInstruction(big, "latest");
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.ok(r.value.length <= 4000);
    assert.ok(r.value.endsWith("latest"));
    assert.ok(!r.value.startsWith("0"));
  }
});

test("missing-website services are the review services waiting on a website URL", () => {
  assert.deepEqual(
    missingWebsiteServices({
      "seo-audit": { status: "needs_setup", detail: "Add the client's website URL, then redeploy to run the audit." },
      "ai-seo": { status: "needs_setup", detail: "Add the client's website URL, then redeploy to run the analysis." },
      "voice-agent": { status: "needs_setup", detail: "VAPI_API_KEY isn't set in Vercel yet." },
      prospector: { status: "needs_setup", detail: "website URL" },
    }),
    ["seo-audit", "ai-seo"],
  );
});

test("stampDrafts marks only built review services as fresh drafts", () => {
  const out = stampDrafts(
    { chatbot: { status: "active", review: "approved", reviewed_at: "x" }, prospector: { status: "manual" } },
    ["chatbot", "prospector"],
    "2026-12-01T00:00:00Z",
  );
  assert.deepEqual(out.chatbot, { status: "active", review: "draft", built_at: "2026-12-01T00:00:00Z" });
  assert.deepEqual(out.prospector, { status: "manual" });
});

test("revised lists: JSON arrays only, trimmed, capped at 8, null on junk", () => {
  assert.deepEqual(parseRevisedFixes('Here: [{"label":"Title","fix":"Add a title"}]'), [{ label: "Title", fix: "Add a title" }]);
  assert.equal(parseRevisedFixes("no json"), null);
  assert.equal(parseRevisedFixes('[{"label":1}]'), null);
  assert.equal(parseRevisedFixes(JSON.stringify(Array.from({ length: 12 }, () => ({ label: "a", fix: "b" }))))?.length, 8);
  assert.deepEqual(parseRevisedStrings('["one", " two "]'), ["one", "two"]);
  assert.equal(parseRevisedStrings("[]"), null);
  assert.equal(parseRevisedStrings('{"a":1}'), null);
});

test("service labels", () => {
  assert.equal(serviceLabel("voice-agent"), "AI receptionist");
  assert.equal(serviceLabel("seo-audit"), "SEO audit");
  assert.equal(serviceLabel("ai-seo"), "AI search report");
  assert.equal(serviceLabel("other-thing"), "other thing");
});

test("stampDrafts keeps already-approved services approved on live clients (no hiding, no re-send)", () => {
  const services = { chatbot: { status: "active" }, "seo-audit": { status: "active", review: "approved", reviewed_at: "r" }, "ai-seo": { status: "active", review: "changes" } };
  const out = stampDrafts(services, ["chatbot", "seo-audit", "ai-seo"], "2026-12-02T00:00:00Z", "live");
  assert.equal(out.chatbot.review, undefined);
  assert.equal(out["seo-audit"].review, "approved");
  assert.equal(out["ai-seo"].review, "draft");
  // Before go-live every build is a draft.
  assert.equal(stampDrafts(services, ["seo-audit"], "t", "building")["seo-audit"].review, "draft");
});

test("a failed rebuild becomes a failed draft card instead of a stuck rebuilding card", () => {
  const out = markRebuildFailed({ "seo-audit": { status: "active", review: "changes" }, chatbot: { status: "active" } }, "seo-audit", "save failed", "t");
  assert.deepEqual(out["seo-audit"], { status: "error", review: "draft", detail: "Rebuild failed: save failed", built_at: "t" });
  assert.equal(draftCards([{ slug: "a", name: "A", services: out }])[0].kind, "failed");
  assert.deepEqual(out.chatbot, { status: "active" });
});

test("a website still building (pending draft) shows as rebuilding, not reviewable", () => {
  const cards = draftCards([{ slug: "a", name: "A", services: { website: { status: "pending", review: "draft", built_at: "t", detail: "Building pages" } } }]);
  assert.equal(cards[0].kind, "rebuilding");
  assert.equal(cards[0].label, "Website");
});
