import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clientSiteLiveEmail,
  clientSiteLeadEmail,
  ownerNewSignupEmail,
  clientWelcomeEmail,
  clientReadyForReviewEmail,
  ownerFeedbackEmail,
  siteFixPlanEmail,
  contactAutoReplyEmail,
  ownerLeadReminderEmail,
  mockupReadyEmail,
  mockupFailedEmail,
  ownerMockupLeadEmail,
  ownerPaymentEmail,
  clientPaymentLinkEmail,
  formatUsd,
  ownerDraftsReadyEmail,
  clientServiceReadyEmail,
  ownerPhoneChoiceEmail,
  clientWeeklySummaryEmail,
  ownerWeeklyDigestEmail,
  clientPasswordLinkEmail,
  ownerSiteApprovedEmail,
  ownerSiteChangesEmail,
} from "./lifecycle-emails.ts";

test("welcome email links the portal and booking page and lists needs", () => {
  const e = clientWelcomeEmail({ contactName: "Dana", businessName: "Haul Hero", portalUrl: "https://jontri.com/p/tok", bookingUrl: "https://cal.example/x", needs: ["Add the chatbot code"], awaitingProposal: false });
  assert.match(e.subject, /Haul Hero/);
  assert.match(e.html, /href="https:\/\/jontri\.com\/p\/tok"/);
  assert.match(e.html, /href="https:\/\/cal\.example\/x"/);
  assert.match(e.html, /Add the chatbot code/);
});

test("proposal welcome says a proposal is coming", () => {
  const e = clientWelcomeEmail({ contactName: "Dana", businessName: "B", portalUrl: "https://jontri.com/p/t", bookingUrl: "https://c", needs: [], awaitingProposal: true });
  assert.match(e.html, /proposal/i);
});

test("user-supplied text is escaped everywhere", () => {
  const evil = `<script>alert(1)</script>`;
  const a = ownerNewSignupEmail({ businessName: evil, contactName: evil, email: "a@b.co", phone: evil, packageName: "Tier 1", stageLabel: "Kickoff", dashboardUrl: "https://jontri.com/dashboard" });
  const b = ownerFeedbackEmail({ businessName: "B", action: "changes", note: evil, dashboardUrl: "https://jontri.com/dashboard" });
  const c = clientReadyForReviewEmail({ contactName: evil, businessName: "B", portalUrl: "https://jontri.com/p/t" });
  for (const e of [a, b, c]) assert.equal(e.html.includes("<script>"), false);
  assert.match(b.html, /&lt;script&gt;/);
  assert.match(b.subject, /changes/i);
  assert.match(ownerFeedbackEmail({ businessName: "B", action: "approve", note: "", dashboardUrl: "x" }).subject, /approved/i);
});

test("subjects strip newlines (no header injection)", () => {
  const e = ownerNewSignupEmail({ businessName: "Acme\r\nBcc: x@y.z", contactName: "A", email: "a@b.co", phone: "1", packageName: "T", stageLabel: "K", dashboardUrl: "d" });
  assert.equal(/[\r\n]/.test(e.subject), false);
});

test("fix-plan email shows every score, every fix and the booking link, escaped", () => {
  const evil = `<img src=x onerror=alert(1)>`;
  const e = siteFixPlanEmail({
    site: "northwind-aviation.com",
    name: evil,
    scores: { seo: 61, speed: 80, ai: 40, trust: 72 },
    wins: [{ title: "Add a page title", detail: evil }, { title: "Add an llms.txt", detail: "Helps ChatGPT." }],
    bookingUrl: "https://cal.example/x",
  });
  assert.match(e.subject, /northwind-aviation\.com/);
  for (const n of ["61", "80", "40", "72"]) assert.match(e.html, new RegExp(`>${n}<`));
  assert.match(e.html, /Add a page title/);
  assert.match(e.html, /Helps ChatGPT\./);
  assert.match(e.html, /href="https:\/\/cal\.example\/x"/);
  assert.equal(e.html.includes("<img"), false);
});

test("fix-plan email invites them to sign up for the full audit", () => {
  const e = siteFixPlanEmail({ site: "summit.com", name: "Summit HVAC", scores: { seo: 1, speed: 2, ai: 3, trust: 4 }, wins: [], bookingUrl: "https://cal.example/x", signupUrl: "https://jontri.com/onboarding" });
  assert.match(e.html, /Want the full picture\?/);
  assert.match(e.html, /recommend Summit HVAC/);
  assert.match(e.html, /href="https:\/\/jontri\.com\/onboarding"/);
});

test("contact auto-reply promises a reply and offers the booking link", () => {
  const e = contactAutoReplyEmail({ bookingUrl: "https://cal.example/x" });
  assert.match(e.subject, /got your message/i);
  assert.match(e.html, /one business day/);
  assert.match(e.html, /href="https:\/\/cal\.example\/x"/);
});

test("lead reminder lists each lead with a reply link, escaped", () => {
  const e = ownerLeadReminderEmail({
    leads: [
      { email: "pat@northwind-aviation.com", name: "Pat", phone: "720-555-0101", company: "Northwind", website: "northwind-aviation.com", summary: "Scored northwind-aviation.com", ageDays: 3 },
      { email: "x@y.co", summary: "<script>x</script>", ageDays: 2 },
    ],
    dashboardUrl: "https://jontri.com/dashboard",
  });
  assert.match(e.subject, /2 leads/);
  assert.match(e.html, /href="mailto:pat@northwind-aviation\.com/);
  assert.match(e.html, /3 days/);
  assert.match(e.html, /href="https:\/\/jontri\.com\/dashboard"/);
  assert.equal(e.html.includes("<script>"), false);
  assert.match(ownerLeadReminderEmail({ leads: [{ email: "a@b.co", summary: "s", ageDays: 2 }], dashboardUrl: "d" }).subject, /1 lead /);
});

test("mockup ready email links the mockup, booking and sign-up", () => {
  const e = mockupReadyEmail({ site: "summit.com", url: "https://jontri.com/mockup/abc", bookingUrl: "https://cal.example/x", signupUrl: "https://jontri.com/onboarding" });
  assert.match(e.subject, /summit\.com/);
  for (const href of ["https://jontri.com/mockup/abc", "https://cal.example/x", "https://jontri.com/onboarding"]) assert.ok(e.html.includes(`href="${href}"`), href);
});

test("mockup failed email apologizes and offers a call", () => {
  const e = mockupFailedEmail({ site: "summit.com", bookingUrl: "https://cal.example/x" });
  assert.match(e.html, /couldn't/i);
  assert.match(e.html, /href="https:\/\/cal\.example\/x"/);
});

test("owner mockup lead email says what happened", () => {
  assert.match(ownerMockupLeadEmail({ email: "a@b.co", site: "b.co", outcome: "ready", url: "https://jontri.com/mockup/abc", dashboardUrl: "d" }).html, /href="https:\/\/jontri\.com\/mockup\/abc"/);
  assert.match(ownerMockupLeadEmail({ email: "a@b.co", site: "b.co", outcome: "capped", dashboardUrl: "d" }).html, /daily cap/i);
  assert.match(ownerMockupLeadEmail({ email: "a@b.co", site: "b.co", outcome: "failed", dashboardUrl: "d" }).subject, /b\.co/);
});

test("formatUsd: whole dollars without cents, commas", () => {
  assert.equal(formatUsd(75_000), "$750");
  assert.equal(formatUsd(150_000), "$1,500");
  assert.equal(formatUsd(1250), "$12.50");
});

test("owner payment emails: paid shows the amount; failed and canceled say so; all escaped", () => {
  const paid = ownerPaymentEmail({ kind: "paid", business: "Acme <HVAC>", amountCents: 75_000, dashboardUrl: "https://jontri.com/dashboard" });
  assert.match(paid.subject, /Acme <HVAC> paid \$750/);
  assert.match(paid.html, /Acme &lt;HVAC&gt;/);
  assert.doesNotMatch(paid.html, /<HVAC>/);
  assert.match(paid.html, /https:\/\/jontri.com\/dashboard/);
  assert.match(ownerPaymentEmail({ kind: "failed", business: "Acme", dashboardUrl: "x" }).subject, /Payment failed: Acme/);
  assert.match(ownerPaymentEmail({ kind: "canceled", business: "Acme", dashboardUrl: "x" }).subject, /Acme canceled/);
  assert.doesNotMatch(ownerPaymentEmail({ kind: "paid", business: "A\r\nBcc: x", dashboardUrl: "x" }).subject, /[\r\n]/);
});

test("client payment link email: price, pay link to the portal, escaped name", () => {
  const e = clientPaymentLinkEmail({ contactName: "Dana <b>", business: "Acme", monthlyDollars: 4000, payUrl: "https://jontri.com/p/tok?pay=1" });
  assert.match(e.subject, /\$4,000\/mo/);
  assert.match(e.html, /href="https:\/\/jontri.com\/p\/tok\?pay=1"/);
  assert.match(e.html, /Dana &lt;b&gt;/);
  assert.match(e.html, /Pay now/);
});

test("owner duplicate-subscription alert says what to do", () => {
  const e = ownerPaymentEmail({ kind: "duplicate", business: "Acme", amountCents: 150_000, dashboardUrl: "x" });
  assert.match(e.subject, /double subscription: Acme/i);
  assert.match(e.html, /refund/i);
});

test("drafts-ready email counts drafts, waiting and failed, and links the Review tab", () => {
  const e = ownerDraftsReadyEmail({ business: "Acme <x>", drafts: 3, waiting: 1, failed: 0, reviewUrl: "https://jontri.com/dashboard?view=review" });
  assert.match(e.subject, /Acme <x>: 3 drafts ready to review/);
  assert.match(e.html, /1 waiting on the client/);
  assert.doesNotMatch(e.html, /failed/);
  assert.match(e.html, /Acme &lt;x&gt;/);
  assert.match(e.html, /view=review/);
});

test("service-ready email names the service and the next step", () => {
  const chat = clientServiceReadyEmail({ contactName: "Dana", business: "Acme", serviceKey: "chatbot", portalUrl: "https://jontri.com/p/t" });
  assert.match(chat.subject, /AI Chatbot is ready/);
  assert.match(chat.html, /add the chatbot code/i);
  const voice = clientServiceReadyEmail({ contactName: "Dana", business: "Acme", serviceKey: "voice-agent", portalUrl: "https://jontri.com/p/t" });
  assert.match(voice.html, /choose how calls reach/i);
  assert.match(voice.html, /href="https:\/\/jontri.com\/p\/t"/);
});

test("phone choice email says which choice and to get the number", () => {
  const e = ownerPhoneChoiceEmail({ business: "Acme", choice: "keep", dashboardUrl: "https://jontri.com/dashboard" });
  assert.match(e.subject, /Acme/);
  assert.match(e.html, /keep their current number/i);
  assert.match(e.html, /Get phone number/);
});

test("weekly summary: sections only when there is data; score changes marked", () => {
  const e = clientWeeklySummaryEmail({
    contactName: "Dana", business: "Acme <x>",
    calls: { answered: 14, handedOff: 2, avgMinutes: 2.5, afterHours: 5 },
    scores: { now: { seo: 82, trust: 60 }, prev: { seo: 80, trust: 60 } },
    checksPassed: ["AI receptionist is online"], bookingUrl: "https://cal.com/x", portalUrl: "https://jontri.com/p/t",
  });
  assert.match(e.subject, /Your AI crew this week: Acme <x>/);
  assert.match(e.html, /14<\/strong> calls answered/);
  assert.match(e.html, /5<\/strong> outside business hours/);
  assert.match(e.html, /▲ 2/);
  assert.doesNotMatch(e.html, /Chatbot/);
  assert.match(e.html, /Acme &lt;x&gt;/);
});

test("weekly summary: quiet week says it's standing by and lists passed checks", () => {
  const e = clientWeeklySummaryEmail({ contactName: "Dana", business: "Acme", checksPassed: ["Chatbot answered a test question"], bookingUrl: "b", portalUrl: "p" });
  assert.match(e.html, /standing by/i);
  assert.match(e.html, /Chatbot answered a test question/);
});

test("owner digest: counts, problems, still-checking and failed sends", () => {
  const e = ownerWeeklyDigestEmail({ weekStart: "2026-11-30", healthy: 6, attention: [{ business: "Acme", problems: ["Chatbot code on website: missing"] }], pending: ["Bolt"], failedSends: ["Cedar"], reviewUrl: "https://jontri.com/dashboard?view=review" });
  assert.match(e.subject, /6 healthy, 1 needs? attention/);
  assert.match(e.html, /Chatbot code on website: missing/);
  assert.match(e.html, /Bolt/);
  assert.match(e.html, /Cedar/);
});

test("password link email: subject per purpose, escaped one-time link, 1 hour", () => {
  const set = clientPasswordLinkEmail({ purpose: "set", url: "https://jontri.com/reset-password?t=a&b=<x>" });
  assert.match(set.subject, /Set your Jontri password/);
  assert.match(set.html, /t=a&amp;b=&lt;x&gt;/);
  assert.match(set.html, /1 hour/);
  assert.match(clientPasswordLinkEmail({ purpose: "reset", url: "https://x" }).subject, /Reset your Jontri password/);
});

test("welcome email tells clients they can sign in on jontri.com", () => {
  const e = clientWelcomeEmail({ contactName: "Dana", businessName: "Acme", portalUrl: "https://jontri.com/p/t", bookingUrl: "b", needs: [], awaitingProposal: false });
  assert.match(e.html, /Client login/);
});

test("website emails: client preview ready, owner told of approval and change requests", () => {
  assert.match(clientServiceReadyEmail({ contactName: "D", business: "Acme", serviceKey: "website", portalUrl: "https://jontri.com/p/t" }).html, /preview your new website/i);
  assert.match(ownerSiteApprovedEmail({ business: "Acme <x>", dashboardUrl: "d" }).subject, /Acme <x> approved their website/);
  const ch = ownerSiteChangesEmail({ business: "Acme", note: "More <b>photos</b>", dashboardUrl: "d" });
  assert.match(ch.html, /More &lt;b&gt;photos&lt;\/b&gt;/);
  assert.match(ch.subject, /Acme asked for website changes/);
});

test("clientSiteLeadEmail escapes visitor input", () => {
  const e = clientSiteLeadEmail({ business: "Acme", host: "acme.com", lead: { name: "<b>Jane</b>", email: "j@x.co", phone: "", message: "<script>x</script>", extra: { "<i>k</i>": "v" } } });
  assert.doesNotMatch(e.html, /<script>|<b>Jane|<i>k/);
  assert.match(e.subject, /New message from your website: <b>Jane<\/b>/);
});

test("live emails mention the address and escape names", () => {
  const e = clientSiteLiveEmail({ contactName: "<x>", business: "Acme & Co", url: "https://acme.jontrisites.com", onSubdomain: true, portalUrl: "https://jontri.com/p/t" });
  assert.match(e.subject, /acme\.jontrisites\.com/);
  assert.match(e.html, /Connect your domain/);
  assert.doesNotMatch(e.html, /<x>/);
  assert.doesNotMatch(clientSiteLiveEmail({ contactName: "", business: "A", url: "https://acme.com", onSubdomain: false, portalUrl: "u" }).html, /Connect your domain/);
});
