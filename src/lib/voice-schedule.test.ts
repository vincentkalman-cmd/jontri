import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultSchedule, validateSchedule, readSchedule, aiShouldAnswer, scheduleSummary,
  appendHistory, loopsToBusinessLine, toE164Us, DAYS, routingNeeded,
} from "./voice-schedule.ts";

const base = defaultSchedule("America/Denver", "+17205550100");

test("defaults: 24/7, Mon-Fri 8-5, given zone and number", () => {
  assert.equal(base.mode, "always");
  assert.equal(base.timezone, "America/Denver");
  assert.deepEqual(base.businessHours.mon, { open: true, start: "08:00", end: "17:00" });
  assert.equal(base.businessHours.sat.open, false);
  assert.deepEqual(base.aiHours, base.businessHours);
  assert.equal(base.offHoursNumber, "+17205550100");
  assert.deepEqual(DAYS, ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
  assert.equal(defaultSchedule("Not/AZone").timezone, "America/Denver");
});

test("US numbers normalize to E.164", () => {
  assert.equal(toE164Us("(720) 555-0100"), "+17205550100");
  assert.equal(toE164Us("1-720-555-0100"), "+17205550100");
  assert.equal(toE164Us("555-0100"), null);
  assert.equal(toE164Us("+44 20 7946 0958"), null);
});

test("'always' answers at any time", () => {
  assert.equal(aiShouldAnswer(base, Date.parse("2026-11-29T09:00:00Z")), true);
});

test("'closed' preset: AI answers outside business hours, in the client's zone, across DST", () => {
  const s = { ...base, mode: "closed" as const };
  // Mon 2026-03-09 is after the March 8 DST change: 15:00Z = 09:00 MDT -> business open -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-03-09T15:00:00Z")), false);
  // Fri 2026-03-06 before DST: 14:30Z = 07:30 MST -> before opening -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-03-06T14:30:00Z")), true);
  // Fri 2026-10-30 (MDT): 14:30Z = 08:30 -> open -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-10-30T14:30:00Z")), false);
  // Mon 2026-11-02 after the Nov 1 change: 14:30Z = 07:30 MST -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-02T14:30:00Z")), true);
  // Saturday noon Denver -> closed day -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-28T19:00:00Z")), true);
  // End time is exclusive: 17:00 MST Mon = 00:00Z Tue -> AI on
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-03T00:00:00Z")), true);
});

test("'custom' hours, including a range that runs past midnight and wraps Sunday->Monday", () => {
  const night = { open: true, start: "22:00", end: "06:00" };
  const off = { open: false, start: "08:00", end: "17:00" };
  const s = {
    ...base,
    mode: "custom" as const,
    aiHours: { mon: off, tue: off, wed: off, thu: off, fri: off, sat: off, sun: night },
  };
  // Sun 2026-11-29 23:00 MST = Mon 06:00Z -> inside Sunday's night range
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T06:00:00Z")), true);
  // Mon 03:00 MST = 10:00Z -> still Sunday's overnight range
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T10:00:00Z")), true);
  // Mon 07:00 MST = 14:00Z -> past 06:00 -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T14:00:00Z")), false);
  // Sun 21:00 MST = Mon 04:00Z -> before 22:00 -> AI off
  assert.equal(aiShouldAnswer(s, Date.parse("2026-11-30T04:00:00Z")), false);
});

test("validation: good input is normalized, bad input is rejected with a plain message", () => {
  const ok = validateSchedule({ ...base, mode: "closed", offHoursNumber: "(720) 555-0100", extra: "x", history: [{ by: "owner" }] });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.schedule.offHoursNumber, "+17205550100");
    assert.equal("extra" in ok.schedule, false);
    assert.equal("history" in ok.schedule, false, "callers can't set history");
  }
  assert.equal(validateSchedule({ ...base, mode: "sometimes" }).ok, false);
  assert.equal(validateSchedule({ ...base, timezone: "Mars/Base" }).ok, false);
  assert.equal(validateSchedule({ ...base, mode: "custom", offHoursNumber: "" }).ok, false, "off-hours number required");
  assert.equal(validateSchedule({ ...base, mode: "always", offHoursNumber: "" }).ok, true, "not required for 24/7");
  const badTime = { ...base.businessHours, mon: { open: true, start: "8am", end: "17:00" } };
  assert.equal(validateSchedule({ ...base, businessHours: badTime }).ok, false);
  const same = { ...base.businessHours, mon: { open: true, start: "09:00", end: "09:00" } };
  assert.equal(validateSchedule({ ...base, businessHours: same }).ok, false);
  const r = validateSchedule({ ...base, mode: "custom", offHoursNumber: "nope" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /phone number/i);
  assert.equal(validateSchedule(null).ok, false);
});

test("readSchedule: stored garbage -> null; stored valid -> sanitized with capped history", () => {
  assert.equal(readSchedule(undefined), null);
  assert.equal(readSchedule({ mode: "custom" }), null);
  const history = Array.from({ length: 25 }, (_, i) => ({ at: `2026-11-28T00:00:${String(i).padStart(2, "0")}Z`, by: "owner", summary: `s${i}` }));
  const s = readSchedule({ ...base, history: [...history, { at: 1, by: "hacker", summary: "<b>" }] });
  assert.ok(s);
  assert.equal(s!.history.length, 20);
  assert.ok(s!.history.every((h) => h.by === "owner" || h.by === "client"));
});

test("history is newest-first and capped at 20", () => {
  let h: ReturnType<typeof appendHistory> = [];
  for (let i = 0; i < 22; i++) h = appendHistory(h, { at: `t${i}`, by: "client", summary: `s${i}` });
  assert.equal(h.length, 20);
  assert.equal(h[0].summary, "s21");
});

test("summary reads like a sentence", () => {
  assert.match(scheduleSummary(base), /24\/7/);
  assert.match(scheduleSummary({ ...base, mode: "closed" }), /when the business is closed.*\(720\) 555-0100/);
  assert.match(scheduleSummary({ ...base, mode: "custom" }), /custom hours/);
});

test("loop warning when off-hours number is the business line", () => {
  assert.equal(loopsToBusinessLine("+17205550100", "(720) 555-0100"), true);
  assert.equal(loopsToBusinessLine("+13035550100", "(720) 555-0100"), false);
  assert.equal(loopsToBusinessLine("", "(720) 555-0100"), false);
});

test("routing is only needed once the client has both a phone number and an assistant", () => {
  assert.equal(routingNeeded({}), null);
  assert.equal(routingNeeded({ assistantId: "a" }), null);
  assert.equal(routingNeeded({ phoneNumberId: "p" }), null);
  assert.deepEqual(routingNeeded({ phoneNumberId: "p", assistantId: "a" }), { phoneNumberId: "p", assistantId: "a" });
  assert.equal(routingNeeded({ phoneNumberId: 5, assistantId: "a" }), null);
});
