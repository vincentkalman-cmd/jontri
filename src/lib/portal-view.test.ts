import { test } from "node:test";
import assert from "node:assert/strict";
import { buildServiceViews } from "./portal-view.ts";

const config = {
  vapiApiKey: "sk_live_TOPSECRET_ROOT",
  chatbot: { primaryColor: "#35e0c2", websiteKnowledge: "PRIVATE_SCRAPE", openaiApiKey: "sk-SECRET2" },
  "voice-agent": { vapiApiKey: "vapi_SECRET3", assistantId: "asst_1", phoneNumber: "+17205550199", businessPhone: "720-555-0100", businessHours: "Mon-Fri" },
  "seo-audit": { audit: { scores: { seo: 80, ai: 50, speed: 70, trust: 60 }, fixes: Array.from({ length: 8 }, (_, i) => ({ label: `L${i}`, fix: `F${i}` })), checkedAt: "2026-11-28" } },
  "ai-seo": { analysis: { overall_score: 7, top_recommendations: ["a", "b", "c", "d", "e", "f"], raw_notes: "INTERNAL_ONLY" }, checkedAt: "2026-11-28" },
};
const services = {
  chatbot: { status: "active", detail: "Chatbot is live." },
  "voice-agent": { status: "active" },
  "seo-audit": { status: "active" },
  "ai-seo": { status: "active" },
  "review-mgmt": { status: "manual" },
};

test("portal view never contains secrets or raw config", () => {
  const json = JSON.stringify(buildServiceViews(services, config, "haul-hero", "https://jontri.com"));
  for (const secret of ["TOPSECRET", "SECRET2", "SECRET3", "PRIVATE_SCRAPE", "INTERNAL_ONLY", "asst_1", "vapiApiKey"]) {
    assert.equal(json.includes(secret), false, `leaked ${secret}`);
  }
});

test("portal view exposes the useful bits, capped", () => {
  const v = buildServiceViews(services, config, "haul-hero", "https://jontri.com");
  assert.match(v.chatbot.embedCode || "", /client=haul-hero&color=%2335e0c2/);
  assert.equal(v["voice-agent"].phoneNumber, "+17205550199");
  assert.equal(v["seo-audit"].scores?.seo, 80);
  assert.equal(v["seo-audit"].fixes?.length, 5);
  assert.equal(v["ai-seo"].aiScore, 7);
  assert.equal(v["ai-seo"].recommendations?.length, 5);
  assert.equal(v["review-mgmt"].status, "manual");
});

test("bad stored values are ignored, not echoed", () => {
  const v = buildServiceViews(
    { chatbot: { status: "active" }, "voice-agent": { status: "active" } },
    { chatbot: { primaryColor: "red\" onload=\"x" }, "voice-agent": { phoneNumber: { evil: true } } },
    "s",
    "https://jontri.com",
  );
  assert.match(v.chatbot.embedCode || "", /color=%2335e0c2/);
  assert.equal(v["voice-agent"].phoneNumber, undefined);
});

test("internal ops messages (service detail) never reach the client portal", () => {
  const v = buildServiceViews(
    { "voice-agent": { status: "needs_setup", detail: "VAPI_API_KEY isn't set in Vercel yet." }, chatbot: { status: "error", detail: "fetch failed: ECONNREFUSED" } },
    {},
    "s",
    "https://jontri.com",
  );
  assert.equal(JSON.stringify(v).includes("VAPI_API_KEY"), false);
  assert.equal(JSON.stringify(v).includes("ECONNREFUSED"), false);
  assert.equal(v["voice-agent"].detail, undefined);
});

test("a newly bought AI number is flagged as activating for the client", () => {
  const now = Date.parse("2026-11-28T20:05:00.000Z");
  const cfg = { "voice-agent": { phoneNumber: "+17087943482", phoneNumberBoughtAt: "2026-11-28T20:00:00.000Z" } };
  const v = buildServiceViews({ "voice-agent": { status: "active" } }, cfg, "x", "https://jontri.com", now);
  assert.equal(v["voice-agent"].phoneNumber, "+17087943482");
  assert.equal(v["voice-agent"].numberActivating, true);
  const later = buildServiceViews({ "voice-agent": { status: "active" } }, cfg, "x", "https://jontri.com", now + 3_600_000);
  assert.equal(later["voice-agent"].numberActivating, undefined);
});

test("drafts are hidden from the client: status only, no results", () => {
  const v = buildServiceViews(
    {
      chatbot: { status: "active", review: "draft" } as never,
      "seo-audit": { status: "active", review: "changes" } as never,
      "voice-agent": { status: "active", review: "draft" } as never,
    },
    { "seo-audit": { audit: { scores: { seo: 50 }, fixes: [{ label: "a", fix: "b" }] } }, "voice-agent": { phoneNumber: "+17085550100", businessPhone: "x" } },
    "acme",
    "https://jontri.com",
  );
  assert.deepEqual(v.chatbot, { status: "pending", visible: false });
  assert.deepEqual(v["seo-audit"], { status: "pending", visible: false });
  assert.deepEqual(v["voice-agent"], { status: "pending", visible: false });
});

test("approved and legacy services show their results", () => {
  const v = buildServiceViews(
    { chatbot: { status: "active", review: "approved" } as never, "seo-audit": { status: "active" } },
    { "seo-audit": { audit: { scores: { seo: 50 } } } },
    "acme",
    "https://jontri.com",
  );
  assert.equal(v.chatbot.visible, true);
  assert.match(v.chatbot.embedCode || "", /client=acme/);
  assert.deepEqual(v["seo-audit"].scores, { seo: 50 });
});

test("owner preview can include drafts; phone choice is passed through", () => {
  const v = buildServiceViews(
    { "voice-agent": { status: "active", review: "draft" } as never },
    { "voice-agent": { businessPhone: "303", phoneChoice: "keep" } },
    "acme", "https://jontri.com", Date.now(), { includeDrafts: true },
  );
  assert.equal(v["voice-agent"].businessPhone, "303");
  assert.equal(v["voice-agent"].phoneChoice, "keep");
});

test("website: preview link only once approved; client sees 'making your changes' while it rebuilds", () => {
  const cfg = { website: { previewUrl: "/site-preview/abc", siteStatus: "client_review" } };
  const ok = buildServiceViews({ website: { status: "active", review: "approved" } as never }, cfg, "acme", "https://jontri.com");
  assert.equal(ok.website.previewUrl, "/site-preview/abc");
  assert.equal(ok.website.siteStatus, "client_review");
  const draft = buildServiceViews({ website: { status: "active", review: "draft" } as never }, cfg, "acme", "https://jontri.com");
  assert.deepEqual(draft.website, { status: "pending", visible: false });
  const changing = buildServiceViews({ website: { status: "pending", review: "changes" } as never }, { website: { previewUrl: "/site-preview/abc", siteStatus: "changes" } }, "acme", "https://jontri.com");
  assert.deepEqual(changing.website, { status: "pending", visible: false, siteStatus: "changes" });
});
