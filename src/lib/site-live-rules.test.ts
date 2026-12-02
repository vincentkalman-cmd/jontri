import { test } from "node:test";
import assert from "node:assert/strict";
import { goLivePlan, liveHost, domainState, type LiveSite } from "./site-live-rules.ts";

const s = (o: Partial<LiveSite>): LiveSite => ({ status: "client_approved", approved_version: 4, live_version: null, subdomain: null, domain: null, domain_status: null, live_at: null, domain_live_at: null, ...o });

test("goLivePlan: needs client approval and somewhere to live", () => {
  assert.equal(goLivePlan(s({ status: "client_review" }), "jontrisites.com").live, false);
  assert.equal(goLivePlan(s({ approved_version: null }), "jontrisites.com").live, false);
  assert.equal(goLivePlan(s({}), "").live, false); // no base domain, no own domain
  assert.equal(goLivePlan(s({ domain: "acme.com", domain_status: "pending" }), "").live, false);
  assert.deepEqual(goLivePlan(s({}), "jontrisites.com"), { live: true, assignSubdomain: true, firstLive: true, domainNowLive: false, changesLive: false });
  assert.deepEqual(goLivePlan(s({ domain: "acme.com", domain_status: "verified" }), ""), { live: true, assignSubdomain: false, firstLive: true, domainNowLive: true, changesLive: false });
});

test("goLivePlan: domain joining later and re-approved changes", () => {
  const live = s({ subdomain: "acme", live_version: 4, live_at: "2026-12-01T00:00:00Z" });
  assert.deepEqual(goLivePlan({ ...live, domain: "acme.com", domain_status: "verified" }, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: true, changesLive: false });
  assert.deepEqual(goLivePlan({ ...live, approved_version: 5 }, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: false, changesLive: true });
  assert.deepEqual(goLivePlan(live, "jontrisites.com"), { live: true, assignSubdomain: false, firstLive: false, domainNowLive: false, changesLive: false });
});

test("liveHost prefers a verified own domain", () => {
  assert.equal(liveHost({ subdomain: "acme", domain: "acme.com", domain_status: "verified" }, "jontrisites.com"), "acme.com");
  assert.equal(liveHost({ subdomain: "acme", domain: "acme.com", domain_status: "pending" }, "jontrisites.com"), "acme.jontrisites.com");
  assert.equal(liveHost({ subdomain: "acme", domain: null, domain_status: null }, ""), null);
});

test("domainState reads Vercel's answers", () => {
  assert.equal(domainState(null, null).status, "error");
  const txt = domainState({ verified: false, verification: [{ type: "TXT", domain: "_vercel.acme.com", value: "vc-domain-verify=1" }] }, { misconfigured: true });
  assert.equal(txt.status, "pending");
  assert.match(txt.reason, /TXT/);
  assert.equal(txt.verification.length, 1);
  assert.equal(domainState({ verified: true }, { misconfigured: true }).status, "pending");
  assert.equal(domainState({ verified: true }, null).status, "pending");
  assert.deepEqual(domainState({ verified: true }, { misconfigured: false }), { status: "verified", reason: "", verification: [] });
});
