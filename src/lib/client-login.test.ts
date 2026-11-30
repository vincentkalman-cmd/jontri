import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLoginEmail, ilikeExact } from "./client-login.ts";
import { clientPortalLinksEmail } from "./lifecycle-emails.ts";

test("login email: trimmed, lowercased, rejected when not an email", () => {
  assert.equal(normalizeLoginEmail("  Dana@Example.COM "), "dana@example.com");
  assert.equal(normalizeLoginEmail("nope"), null);
  assert.equal(normalizeLoginEmail("a b@c.com"), null);
  assert.equal(normalizeLoginEmail(""), null);
  assert.equal(normalizeLoginEmail(42), null);
  assert.equal(normalizeLoginEmail("x".repeat(250) + "@a.com"), null);
});

test("ilike pattern matches the exact email only (wildcards escaped)", () => {
  assert.equal(ilikeExact("dana_r@example.com"), "dana\\_r@example.com");
  assert.equal(ilikeExact("a%b@c.com"), "a\\%b@c.com");
  assert.equal(ilikeExact("a\\b@c.com"), "a\\\\b@c.com");
});

test("portal links email lists every business with its own link", () => {
  const e = clientPortalLinksEmail({
    links: [
      { businessName: "Haul Hero", url: "https://jontri.com/p/tok1" },
      { businessName: "<b>Second</b> Co", url: "https://jontri.com/p/tok2" },
    ],
  });
  assert.match(e.subject, /portal/i);
  assert.match(e.html, /href="https:\/\/jontri\.com\/p\/tok1"/);
  assert.match(e.html, /href="https:\/\/jontri\.com\/p\/tok2"/);
  assert.match(e.html, /Haul Hero/);
  assert.ok(!e.html.includes("<b>Second</b>"), "business names are escaped");
});

test("login email: no wildcards or odd characters (they act as patterns in the lookup)", () => {
  assert.equal(normalizeLoginEmail("*@*.**"), null);
  assert.equal(normalizeLoginEmail("a%b@x.co"), null);
  assert.equal(normalizeLoginEmail("a_b@x.co"), "a_b@x.co");
  assert.equal(normalizeLoginEmail("Dana.Smith+jobs@Acme-HVAC.co"), "dana.smith+jobs@acme-hvac.co");
  assert.equal(normalizeLoginEmail("a@b"), null);
  assert.equal(normalizeLoginEmail("a@b.c"), null);
});
