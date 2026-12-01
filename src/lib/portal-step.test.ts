import { test } from "node:test";
import assert from "node:assert/strict";
import { portalStep, stepStates, PORTAL_STEPS } from "./portal-step.ts";

const base = { stage: "signed_up", billingStatus: "unpaid", needsOpen: true, seenWelcome: true };

test("late stages map straight to their step", () => {
  assert.equal(portalStep({ ...base, stage: "live" }), "live");
  assert.equal(portalStep({ ...base, stage: "paused" }), "live");
  assert.equal(portalStep({ ...base, stage: "review" }), "review");
  assert.equal(portalStep({ ...base, stage: "building" }), "build");
  assert.equal(portalStep({ ...base, stage: "live", seenWelcome: false }), "live"); // Welcome never blocks a live client
});

test("early stages: welcome first visit, then payment, then details, then build", () => {
  assert.equal(portalStep({ ...base, seenWelcome: false }), "welcome");
  assert.equal(portalStep(base), "payment");
  assert.equal(portalStep({ ...base, billingStatus: "past_due" }), "payment");
  assert.equal(portalStep({ ...base, billingStatus: "paid" }), "details");
  assert.equal(portalStep({ ...base, billingStatus: null }), "details"); // invoiced manually: no online payment step
  assert.equal(portalStep({ ...base, billingStatus: "paid", needsOpen: false }), "build");
  assert.equal(portalStep({ ...base, stage: "kickoff", billingStatus: "paid", needsOpen: false }), "build");
  assert.equal(portalStep({ ...base, stage: "proposal", billingStatus: "paid" }), "details");
});

test("unknown stage is treated as signed_up", () => {
  assert.equal(portalStep({ ...base, stage: "???" }), "payment");
});

test("stepStates marks done / current / upcoming in order", () => {
  const s = stepStates("details");
  assert.deepEqual(s.map((x) => x.state), ["done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(s.map((x) => x.key), [...PORTAL_STEPS]);
  assert.equal(s[5].label, "Live");
});

test("review fix: payment card shows in Build and Review while a payment is due or just made", async () => {
  const { showBillingCard } = await import("./portal-step.ts");
  assert.equal(showBillingCard({ step: "build", billingStatus: "unpaid", justPaid: false }), true);
  assert.equal(showBillingCard({ step: "review", billingStatus: "past_due", justPaid: false }), true);
  assert.equal(showBillingCard({ step: "build", billingStatus: "paid", justPaid: true }), true);
  assert.equal(showBillingCard({ step: "build", billingStatus: "paid", justPaid: false }), false);
  assert.equal(showBillingCard({ step: "build", billingStatus: null, justPaid: false }), false);
  assert.equal(showBillingCard({ step: "payment", billingStatus: "unpaid", justPaid: false }), false); // the Payment panel already has it
  assert.equal(showBillingCard({ step: "live", billingStatus: "past_due", justPaid: false }), false); // Live has its Billing tab
});

test("review fix: Details only waits on what the client can do in the portal (their website)", async () => {
  const { detailsOpen } = await import("./portal-step.ts");
  assert.equal(detailsOpen({ needsWebsite: true }), true);
  assert.equal(detailsOpen({ needsWebsite: false }), false);
});

test("review fix: Build splits approved services (full controls) from ones still being built", async () => {
  const { splitCrew } = await import("./portal-step.ts");
  assert.deepEqual(splitCrew({ chatbot: { visible: true }, website: { visible: false }, "voice-agent": { visible: true } }), { ready: ["chatbot", "voice-agent"], building: ["website"] });
  assert.deepEqual(splitCrew({}), { ready: [], building: [] });
});
