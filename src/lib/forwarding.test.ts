import { test } from "node:test";
import assert from "node:assert/strict";
import { forwardingGuide } from "./forwarding.ts";

test("forwarding guide fills the AI number into each carrier's codes", () => {
  const g = forwardingGuide("+17087943482");
  assert.ok(g);
  const byName = Object.fromEntries(g!.map((c) => [c.carrier, c]));
  const allText = (c: (typeof g)[number]) => c.steps.map((s) => `${s.label} ${s.dial ?? ""}`).join(" | ");
  assert.match(allText(byName["Verizon"]), /\*71 708-794-3482/);
  assert.match(allText(byName["Verizon"]), /\*72 708-794-3482/);
  assert.match(allText(byName["Verizon"]), /\*73/);
  assert.match(allText(byName["AT&T or T-Mobile"]), /\*\*004\*17087943482#/);
  assert.match(allText(byName["AT&T or T-Mobile"]), /\*\*21\*17087943482#/);
  assert.match(allText(byName["AT&T or T-Mobile"]), /##004#/);
  assert.match(allText(byName["AT&T or T-Mobile"]), /##21#/);
  assert.ok(g!.every((c) => c.steps.every((s) => !s.dial || !/ and /.test(s.dial))), "each code box holds one thing to dial");
  assert.ok(byName["Office phone system (RingCentral, Google Voice, Grasshopper and similar)"], "VoIP systems covered");
});

test("no guide without a usable US number", () => {
  assert.equal(forwardingGuide(""), null);
  assert.equal(forwardingGuide("+442079460958"), null);
});
