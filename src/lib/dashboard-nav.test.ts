import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV_ITEMS, legacyViewPath, activeNav } from "./dashboard-nav.ts";

test("legacy ?view= values map to the new routes", () => {
  assert.equal(legacyViewPath("review"), "/dashboard/review");
  assert.equal(legacyViewPath("clients"), "/dashboard/clients");
  assert.equal(legacyViewPath("leads"), "/dashboard/leads");
  assert.equal(legacyViewPath("outreach"), "/dashboard/outreach");
  assert.equal(legacyViewPath("packages"), "/dashboard/packages");
  assert.equal(legacyViewPath("automations"), "/dashboard/packages?tab=alacarte");
});

test("unknown or missing views stay on Home", () => {
  assert.equal(legacyViewPath(null), null);
  assert.equal(legacyViewPath(""), null);
  assert.equal(legacyViewPath("../../evil"), null);
  assert.equal(legacyViewPath("home"), null);
  assert.equal(legacyViewPath("constructor"), null);
});

test("activeNav matches by route prefix; Home only on /dashboard exactly", () => {
  assert.equal(activeNav("/dashboard"), "home");
  assert.equal(activeNav("/dashboard/review"), "review");
  assert.equal(activeNav("/dashboard/clients/x"), "clients");
  assert.equal(activeNav("/dashboard/unknown"), "home");
});

test("nav order is the approved one", () => {
  assert.deepEqual(NAV_ITEMS.map((n) => n.key), ["home", "review", "clients", "workforce", "billing", "outreach", "leads", "packages"]);
});
