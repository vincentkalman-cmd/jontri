import { test } from "node:test";
import assert from "node:assert/strict";
import { inboundSecret, secretMatches } from "./inbound-secret.ts";

test("inbound secret is stable per key and checked in constant time", () => {
  const a = inboundSecret("key-1");
  assert.equal(a, inboundSecret("key-1"));
  assert.notEqual(a, inboundSecret("key-2"));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(secretMatches(a, "key-1"), true);
  assert.equal(secretMatches(a, "key-2"), false);
  assert.equal(secretMatches(null, "key-1"), false);
  assert.equal(secretMatches("short", "key-1"), false);
  assert.equal(secretMatches(a, ""), false, "no key configured -> nothing matches");
});
