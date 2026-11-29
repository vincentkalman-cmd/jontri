import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVoicePrompt, buildAssistantPayload, buyPhoneNumber, resolveVapiKey, phoneNumberPlan, getPhoneNumber, pickAreaCode, areaCodeSuggestions, inboundServerUrl, phoneRoutingPatch, applyPhoneRouting, inboundReply } from "./vapi.ts";

test("voice prompt includes business facts and honesty rule", () => {
  const p = buildVoicePrompt({
    businessName: "Peak Roofing",
    industry: "roofing",
    servicesOffered: "Repairs\nInspections",
    bookingUrl: "https://cal.example/peak",
    businessHours: "Mon-Fri 7-5",
    clientSlug: "peak-roofing",
  });
  assert.match(p, /Peak Roofing, a roofing business/);
  assert.match(p, /Repairs\nInspections/);
  assert.match(p, /cal\.example\/peak/);
  assert.match(p, /Mon-Fri 7-5/);
  assert.match(p, /If asked whether you are an AI, say yes/);
});

test("assistant payload: default greeting, transfer number only when given, name capped", () => {
  const base = { businessName: "A Very Long Business Name That Keeps Going On", clientSlug: "x" };
  const p = buildAssistantPayload(base);
  assert.equal(p.firstMessage, "Thanks for calling A Very Long Business Name That Keeps Going On! How can I help you today?");
  assert.equal("forwardingPhoneNumber" in p, false);
  assert.ok(String(p.name).length <= 40);
  const q = buildAssistantPayload({ ...base, transferNumber: "+15551234567", greeting: "Hi!" });
  assert.equal(q.forwardingPhoneNumber, "+15551234567");
  assert.equal(q.firstMessage, "Hi!");
  assert.deepEqual(q.metadata, { client_slug: "x" });
});

test("resolveVapiKey prefers the client's key, then Jontri's env key", () => {
  const prev = process.env.VAPI_API_KEY;
  process.env.VAPI_API_KEY = "env-key";
  assert.equal(resolveVapiKey({ vapiApiKey: " client-key " }), "client-key");
  assert.equal(resolveVapiKey({}), "env-key");
  delete process.env.VAPI_API_KEY;
  assert.equal(resolveVapiKey({}), "");
  if (prev !== undefined) process.env.VAPI_API_KEY = prev;
});

test("buyPhoneNumber posts to Vapi and returns the number", async () => {
  const realFetch = globalThis.fetch;
  let seen: { url: string; body: Record<string, unknown>; auth: string } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).Authorization) };
    return new Response(JSON.stringify({ id: "pn_1", number: "+17205550199" }), { status: 201 });
  }) as typeof fetch;
  try {
    const r = await buyPhoneNumber("key", "asst_1", { areaCode: "720", name: "Haul Hero" });
    assert.deepEqual(r, { ok: true, id: "pn_1", number: "+17205550199" });
    assert.equal(seen!.url, "https://api.vapi.ai/phone-number");
    assert.equal(seen!.auth, "Bearer key");
    assert.equal(seen!.body.assistantId, "asst_1");
    assert.equal(seen!.body.numberDesiredAreaCode, "720");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("buyPhoneNumber reports Vapi errors and rejects bad area codes", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ message: ["Area code not available"] }), { status: 400 })) as typeof fetch;
  try {
    assert.deepEqual(await buyPhoneNumber("key", "asst_1", { areaCode: "720" }), { ok: false, error: "Area code not available" });
    assert.equal((await buyPhoneNumber("key", "asst_1", { areaCode: "72a" })).ok, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("phoneNumberPlan never buys twice: existing id means refresh, not buy", () => {
  assert.deepEqual(phoneNumberPlan({ phoneNumberId: "pn_1", phoneNumber: "+1720" }), { action: "existing", number: "+1720" });
  assert.deepEqual(phoneNumberPlan({ phoneNumberId: "pn_1", phoneNumber: "" }), { action: "refresh", id: "pn_1" });
  assert.deepEqual(phoneNumberPlan({ phoneNumber: "+1720" }), { action: "existing", number: "+1720" });
  assert.equal(phoneNumberPlan({}).action, "error");
  assert.deepEqual(phoneNumberPlan({ assistantId: "asst_1" }), { action: "buy", assistantId: "asst_1" });
});

test("getPhoneNumber reads the number Vapi assigned later", async () => {
  const realFetch = globalThis.fetch;
  let url = "";
  globalThis.fetch = (async (u: string) => {
    url = u;
    return new Response(JSON.stringify({ id: "pn_1", number: "+17205550199" }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await getPhoneNumber("key", "pn_1"), { ok: true, id: "pn_1", number: "+17205550199" });
    assert.equal(url, "https://api.vapi.ai/phone-number/pn_1");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("assistant payload uses a model Vapi still accepts (sonnet 4 was retired 2026-06-15)", () => {
  const p = buildAssistantPayload({ businessName: "A", clientSlug: "x" }) as { model: { provider: string; model: string } };
  assert.equal(p.model.provider, "anthropic");
  assert.equal(p.model.model, "claude-sonnet-4-6");
});

test("area code: typed value wins, else the client's US phone, else none", () => {
  assert.equal(pickAreaCode(" 303 ", "(720) 555-0100"), "303");
  assert.equal(pickAreaCode("", "(720) 555-0100"), "720");
  assert.equal(pickAreaCode(undefined, "+1 720-555-0100"), "720");
  assert.equal(pickAreaCode(undefined, "17205550100"), "720");
  assert.equal(pickAreaCode(undefined, "555-0100"), undefined, "too short to hold an area code");
  assert.equal(pickAreaCode(undefined, "+44 20 7946 0958"), undefined, "not a US number");
  assert.equal(pickAreaCode(undefined, null), undefined);
  assert.equal(pickAreaCode("72a", "(720) 555-0100"), "72a", "a typed value is passed through to be validated");
});

test("buyPhoneNumber requires an area code (Vapi rejects requests without one)", async () => {
  const r = await buyPhoneNumber("key", "asst_1", {});
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /area code/i);
});

test("area code suggestions are read from Vapi's 'not available' hint", () => {
  assert.deepEqual(areaCodeSuggestions("This area code is currently not available. Hint: Try one of 708, 734, 804."), ["708", "734", "804"]);
  assert.deepEqual(areaCodeSuggestions("Something else went wrong"), []);
  assert.deepEqual(areaCodeSuggestions("not available. Hint: Try one of 70, 7345"), [], "only 3-digit codes");
});

test("inbound server URL carries slug and assistant for fail-open", () => {
  assert.equal(
    inboundServerUrl("https://jontri.com/", "haul-hero", "asst_1"),
    "https://jontri.com/api/vapi/inbound?c=haul-hero&a=asst_1",
  );
});

test("phone routing: 24/7 re-attaches the assistant; schedules detach it and point at our server", () => {
  const always = phoneRoutingPatch("always", "asst_1", "https://x/api/vapi/inbound?c=a&a=asst_1", "sek");
  assert.equal(always.assistantId, "asst_1");
  assert.equal(always.server, null);
  for (const mode of ["closed", "custom"] as const) {
    const p = phoneRoutingPatch(mode, "asst_1", "https://x/api/vapi/inbound?c=a&a=asst_1", "sek") as { assistantId: unknown; server: { url: string; headers: Record<string, string> } };
    assert.equal(p.assistantId, null);
    assert.equal(p.server.url, "https://x/api/vapi/inbound?c=a&a=asst_1");
    assert.equal(p.server.headers["x-jontri-secret"], "sek");
  }
});

test("applyPhoneRouting PATCHes the number and reports Vapi errors", async () => {
  const orig = globalThis.fetch;
  let seen: { url: string; method: string; body: unknown } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, method: String(init.method), body: JSON.parse(String(init.body)) };
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await applyPhoneRouting("key", "pn_1", { assistantId: "a" }), { ok: true });
    assert.equal(seen!.url, "https://api.vapi.ai/phone-number/pn_1");
    assert.equal(seen!.method, "PATCH");
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: "bad server" }), { status: 400 })) as typeof fetch;
    assert.deepEqual(await applyPhoneRouting("key", "pn_1", {}), { ok: false, error: "bad server" });
  } finally {
    globalThis.fetch = orig;
  }
});

test("inbound reply: AI answers, or the call is transferred to the off-hours number", () => {
  assert.deepEqual(inboundReply(true, "asst_1", "+17205550100"), { assistantId: "asst_1" });
  assert.deepEqual(inboundReply(false, "asst_1", "+17205550100"), { destination: { type: "number", number: "+17205550100" } });
  assert.deepEqual(inboundReply(false, "asst_1", ""), { assistantId: "asst_1" }, "no number -> AI answers");
});

test("voice prompt includes owner instructions as rules, after the business info", () => {
  const p = buildVoicePrompt({ businessName: "Acme HVAC", clientSlug: "acme", knowledgeBase: "We fix furnaces.", instructions: "Never quote prices.\n\nAlways offer a free estimate." });
  assert.match(p, /Instructions from the business \(always follow these\):\nNever quote prices\.\n\nAlways offer a free estimate\./);
  assert.ok(p.indexOf("Instructions from the business") > p.indexOf("We fix furnaces."));
});

test("voice prompt has no instructions section when there are none", () => {
  assert.doesNotMatch(buildVoicePrompt({ businessName: "Acme", clientSlug: "a" }), /Instructions from the business/);
});
