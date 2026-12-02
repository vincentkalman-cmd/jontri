import { test } from "node:test";
import assert from "node:assert/strict";
import { siteHostFor, routeFor, normalizeDomain, dnsRecords, subdomainFor } from "./site-domains.ts";

test("siteHostFor: app hosts are null, others normalised", () => {
  for (const h of ["jontri.com", "www.jontri.com", "WWW.JONTRI.COM:443", "localhost:3100", "127.0.0.1:3100", "jontri-abc123.vercel.app", "", null]) assert.equal(siteHostFor(h), null, String(h));
  assert.equal(siteHostFor("staging.jontri.com", "staging.jontri.com"), null);
  assert.equal(siteHostFor("Acme.com.:443"), "acme.com");
  assert.equal(siteHostFor("www.acme.com"), "www.acme.com");
  assert.equal(siteHostFor("acme-plumbing.jontrisites.com"), "acme-plumbing.jontrisites.com");
});

test("routeFor: site hosts rewrite, app hosts pass, /site-host on app hosts is blocked", () => {
  assert.deepEqual(routeFor("acme.com", "/"), { kind: "site", rewrite: "/site-host/acme.com" });
  assert.deepEqual(routeFor("acme.com", "/services/drains"), { kind: "site", rewrite: "/site-host/acme.com/services/drains" });
  assert.deepEqual(routeFor("acme.com", "/_jontri/contact"), { kind: "site", rewrite: "/site-host/acme.com/_jontri/contact" });
  assert.deepEqual(routeFor("jontri.com", "/dashboard"), { kind: "app" });
  assert.deepEqual(routeFor("jontri.com", "/site-host/acme.com"), { kind: "block" });
  assert.deepEqual(routeFor("localhost:3100", "/site-host"), { kind: "block" });
  assert.deepEqual(routeFor("jontri.com", "/site-hosting-guide"), { kind: "app" });
});

test("normalizeDomain tidies what people paste", () => {
  for (const [input, out] of [["acme.com", "acme.com"], ["  https://www.Acme.com/contact?x=1 ", "acme.com"], ["http://acme.co.uk:8080", "acme.co.uk"], ["acme.com.", "acme.com"], ["shop.acme.com", "shop.acme.com"]] as const) {
    assert.deepEqual(normalizeDomain(input), { ok: true, domain: out }, input);
  }
});

test("normalizeDomain rejects bad and reserved domains with plain errors", () => {
  for (const input of ["", "acme", "192.168.1.1", "ac me.com", "-acme.com", "acme-.com", "jontri.com", "x.jontri.com", "foo.vercel.app", "localhost", "café.com", `${"a".repeat(64)}.com`]) {
    const r = normalizeDomain(input);
    assert.equal(r.ok, false, input);
    if (!r.ok) assert.ok(r.error.length > 10);
  }
  assert.equal(normalizeDomain("acme.jontrisites.com", "jontrisites.com").ok, false);
  assert.equal(normalizeDomain("jontrisites.com", "jontrisites.com").ok, false);
});

test("dnsRecords: apex A, www CNAME, plus Vercel verification TXT with a relative name", () => {
  assert.deepEqual(dnsRecords("acme.com"), [
    { type: "A", name: "@", value: "76.76.21.21" },
    { type: "CNAME", name: "www", value: "cname.vercel-dns.com" },
  ]);
  const r = dnsRecords("acme.com", [{ type: "TXT", domain: "_vercel.acme.com", value: "vc-domain-verify=acme.com,abc" }]);
  assert.deepEqual(r[2], { type: "TXT", name: "_vercel", value: "vc-domain-verify=acme.com,abc" });
});

test("subdomainFor: kebab of the business name, numbered on collision", () => {
  assert.equal(subdomainFor("Acme Plumbing & Heating, LLC", []), "acme-plumbing-and-heating-llc");
  assert.equal(subdomainFor("Acme Plumbing", ["acme-plumbing"]), "acme-plumbing-2");
  assert.equal(subdomainFor("Acme Plumbing", ["acme-plumbing", "acme-plumbing-2"]), "acme-plumbing-3");
  assert.equal(subdomainFor("!!!", []), "site");
  assert.ok(subdomainFor("A".repeat(80), []).length <= 40);
});
