import { test } from "node:test";
import assert from "node:assert/strict";
import { domainCronAction } from "./site-cron.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

test("pending domains are checked; nudged once after 3 days; expired after 14", () => {
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(1), nudged_at: null }, NOW), { check: true, expire: false, nudge: false });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(4), nudged_at: null }, NOW), { check: true, expire: false, nudge: true });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(4), nudged_at: ago(1) }, NOW), { check: true, expire: false, nudge: false });
  assert.deepEqual(domainCronAction({ domain_status: "pending", domain_added_at: ago(15), nudged_at: ago(10) }, NOW), { check: false, expire: true, nudge: false });
});

test("verified, error or missing domains are left alone", () => {
  for (const st of ["verified", "error", null]) assert.deepEqual(domainCronAction({ domain_status: st, domain_added_at: ago(4), nudged_at: null }, NOW), { check: false, expire: false, nudge: false });
});
